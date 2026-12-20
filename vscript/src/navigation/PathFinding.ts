import {
    NavArea,
    NavConnection,
    NAV_DIRECTION_COUNT,
} from "./NavArea";
import {TheNavMesh} from "./NavMesh";

export function DebugDrawNavArea(area: NavArea, durationSeconds: number): void {
    for (let i = 0; i < area.getPolygon().length; i++) {
        const start = area.getCorner(i);
        const end = area.getCorner((i + 1) % area.getPolygon().length);
        const mid = VectorLerp(0.5, start, end);
        DebugDrawText(addVector(mid, Vector(0, 0, 10)), "dir: " + i, true, durationSeconds);
        DebugDrawLine(start, end, 0, 255, 0, false, durationSeconds);
    }

    for (let dir = 0; dir < area.getConnectionDirs().length; dir++) {
        DebugDrawText(addVector(area.getCorner(dir), Vector(0, 0, 15)), "" + dir, false, durationSeconds);

        for (let i = 0; i < area.getConnections(dir).length; i++) {
            const connection = area.getConnections(dir)[i];
            const neighbor = connection.area;
            if (!neighbor) continue;

            for (let i = 0; i < neighbor.getPolygon().length; i++) {
                DebugDrawLine(neighbor.getCorner(i), neighbor.getCorner((i + 1) % neighbor.getPolygon().length), 255, 0, 0, false, durationSeconds);
            }

            const edgeIndex = connection.edgeIndex;
            DebugDrawLine(neighbor.getPolygon()[edgeIndex], addVector(neighbor.getPolygon()[edgeIndex], Vector(0, 0, 5)), 255, 0, 0, false, durationSeconds);
            DebugDrawText(addVector(neighbor.getPolygon()[edgeIndex], Vector(0, 0, 5)), "" + edgeIndex, false, durationSeconds);
        }

    }
}

export function DebugDrawPath(path: Vector[], durationSeconds: number): void {
    for (let i = 0; i < path.length; i++) {
        DebugDrawSphere(path[i], Vector(0, 255, 255), 1, 3, false, durationSeconds);
        if (i > 0) {
            DebugDrawLine(path[i - 1], path[i], 0, 255, 255, false, durationSeconds);
        }
    }
}

// Overlaps narrower than this don't count as a portal.
const MIN_PORTAL_WIDTH = 0.5;

// Connected areas further apart than this have a gap between them (drop downs, seams in the mesh).
const PORTAL_GAP_TOLERANCE = 1;

// Consecutive path points closer than this get merged.
const POINT_MERGE_DISTANCE = 1;

// If the start position is further than this from the mesh, walk onto the mesh before following the path.
const OFF_MESH_TOLERANCE = 16;

// How far around a portal corner we look to tell if it's against a wall or out on open floor.
const WALL_PROBE_DISTANCE = 2;

// Height tolerance for the wall probes. Anything further up or down (ledges, drops) counts as a wall.
const WALL_PROBE_HEIGHT = 18;

/**
 * The opening between two connected areas, from the point of view of an agent walking
 * out of an area and into its neighbor. Left and right are relative to the walking direction.
 */
interface Portal {
    // Segment on the edge of the area being exited.
    left: Vector;
    right: Vector;
    leftIsWall: boolean;
    rightIsWall: boolean;

    // Segment on the edge of the area being entered.
    // Same as left/right unless there's a gap between the areas.
    entryLeft: Vector;
    entryRight: Vector;
    entryLeftIsWall: boolean;
    entryRightIsWall: boolean;
    hasGap: boolean;
}

// Portals only depend on the static mesh, so they're computed once per connection.
const portalCache = new Map<NavConnection, Portal>();

interface EdgeOverlap {
    exitStart: Vector;
    exitEnd: Vector;
    entryStart: Vector;
    entryEnd: Vector;
    gap: number;
}

// cross2D returns twice the signed area of the triangle a, b, c in XY.
// Positive when c is to the left of the line from a to b.
function cross2D(a: Vector, b: Vector, c: Vector): number {
    return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function distance2D(a: Vector, b: Vector): number {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    return Math.sqrt(dx * dx + dy * dy);
}

function isSamePoint(a: Vector, b: Vector): boolean {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    return dx * dx + dy * dy < 1e-6;
}

function distance3(ax: number, ay: number, az: number, bx: number, by: number, bz: number): number {
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/**
 * Finds the section of an area edge that overlaps a neighbor's edge, measured along the area's edge.
 * The edges don't have to touch. If there's a gap, the overlap is projected across it onto the neighbor's edge.
 */
function findEdgeOverlap(area: NavArea, edgeIndex: number, neighbor: NavArea, neighborEdgeIndex: number): EdgeOverlap | null {
    const polygon = area.getPolygon();
    const neighborPolygon = neighbor.getPolygon();
    const a0 = polygon[edgeIndex % polygon.length];
    const a1 = polygon[(edgeIndex + 1) % polygon.length];
    const b0 = neighborPolygon[neighborEdgeIndex % neighborPolygon.length];
    const b1 = neighborPolygon[(neighborEdgeIndex + 1) % neighborPolygon.length];

    const edgeX = a1.x - a0.x;
    const edgeY = a1.y - a0.y;
    const lengthSq = edgeX * edgeX + edgeY * edgeY;
    if (lengthSq < 1e-6) {
        return null;
    }

    // Where the neighbor's edge endpoints land along this edge, where 0 is a0 and 1 is a1.
    const s0 = ((b0.x - a0.x) * edgeX + (b0.y - a0.y) * edgeY) / lengthSq;
    const s1 = ((b1.x - a0.x) * edgeX + (b1.y - a0.y) * edgeY) / lengthSq;
    if (Math.abs(s1 - s0) < 1e-6) {
        return null;
    }

    const lo = Math.max(0, Math.min(s0, s1));
    const hi = Math.min(1, Math.max(s0, s1));
    if ((hi - lo) * Math.sqrt(lengthSq) < MIN_PORTAL_WIDTH) {
        return null;
    }

    const exitStart = VectorLerp(lo, a0, a1);
    const exitEnd = VectorLerp(hi, a0, a1);
    const entryStart = VectorLerp((lo - s0) / (s1 - s0), b0, b1);
    const entryEnd = VectorLerp((hi - s0) / (s1 - s0), b0, b1);
    const gap = distance2D(VectorLerp(0.5, exitStart, exitEnd), VectorLerp(0.5, entryStart, entryEnd));

    return {exitStart, exitEnd, entryStart, entryEnd, gap};
}

function computePortal(area: NavArea, dir: number, connection: NavConnection): Portal {
    const neighbor = connection.area;

    // Connection direction N/E/S/W lines up with the area's edge index, and the connection
    // stores which of the neighbor's edges it touches.
    let overlap = findEdgeOverlap(area, dir, neighbor, connection.edgeIndex);
    if (!overlap) {
        // A handful of baked connections have edge indices that don't match the geometry.
        // Fall back to the closest pair of edges that face each other.
        const center = area.getCenter();
        const neighborCenter = neighbor.getCenter();
        const polyCount = area.getPolygon().length;
        for (let i = 0; i < polyCount; i++) {
            const a0 = area.getCorner(i);
            const a1 = area.getCorner((i + 1) % polyCount);
            const facing = (cross2D(a0, a1, center) > 0) !== (cross2D(a0, a1, neighborCenter) > 0);
            if (!facing) {
                continue;
            }

            for (let j = 0; j < neighbor.getPolygon().length; j++) {
                const candidate = findEdgeOverlap(area, i, neighbor, j);
                if (candidate && (!overlap || candidate.gap < overlap.gap)) {
                    overlap = candidate;
                }
            }
        }
    }

    let left: Vector;
    let right: Vector;
    let entryLeft: Vector;
    let entryRight: Vector;
    if (overlap) {
        // Areas are convex, so the direction from the area's center to the edge is the walking direction.
        const center = area.getCenter();
        const exitMid = VectorLerp(0.5, overlap.exitStart, overlap.exitEnd);
        const endIsLeft = cross2D(center, exitMid, addVector(exitMid, subVector(overlap.exitEnd, overlap.exitStart))) > 0;
        left = endIsLeft ? overlap.exitEnd : overlap.exitStart;
        right = endIsLeft ? overlap.exitStart : overlap.exitEnd;
        entryLeft = endIsLeft ? overlap.entryEnd : overlap.entryStart;
        entryRight = endIsLeft ? overlap.entryStart : overlap.entryEnd;
    } else {
        // No overlapping edges at all. Squeeze through the closest points between the two areas.
        left = area.getClosestPoint(neighbor.getCenter());
        right = left;
        entryLeft = neighbor.getClosestPoint(left);
        entryRight = entryLeft;
    }

    const hasGap = distance2D(VectorLerp(0.5, left, right), VectorLerp(0.5, entryLeft, entryRight)) > PORTAL_GAP_TOLERANCE;
    const leftIsWall = isWallCorner(left);
    const rightIsWall = isWallCorner(right);

    return {
        left,
        right,
        leftIsWall,
        rightIsWall,
        entryLeft,
        entryRight,
        entryLeftIsWall: hasGap ? isWallCorner(entryLeft) : leftIsWall,
        entryRightIsWall: hasGap ? isWallCorner(entryRight) : rightIsWall,
        hasGap,
    };
}

/**
 * A portal corner is against a wall if any of the space around it isn't walkable.
 * Corners out on open floor, where several areas meet, aren't.
 */
function isWallCorner(point: Vector): boolean {
    for (const offsetX of [-WALL_PROBE_DISTANCE, WALL_PROBE_DISTANCE]) {
        for (const offsetY of [-WALL_PROBE_DISTANCE, WALL_PROBE_DISTANCE]) {
            const probe = Vector(point.x + offsetX, point.y + offsetY, point.z);
            if (!TheNavMesh.getAreaByPosition(probe, WALL_PROBE_HEIGHT)) {
                return true;
            }
        }
    }

    return false;
}

function getPortal(area: NavArea, dir: number, connection: NavConnection): Portal {
    let portal = portalCache.get(connection);
    if (!portal) {
        portal = computePortal(area, dir, connection);
        portalCache.set(connection, portal);
    }

    return portal;
}

interface SearchNode {
    area: NavArea;
    parent: SearchNode | null;

    // The connection on the parent area that leads into this area.
    connection: NavConnection | null;
    connectionDir: number;

    // Where the path enters this area. Measuring cost between portal crossings (like Source does)
    // is a much better estimate of walking distance than going center to center, which punishes
    // routes through large areas and makes A* pick strange corridors.
    x: number;
    y: number;
    z: number;

    g: number;
    f: number;
    closed: boolean;
}

/**
 * Binary min-heap keyed on f score.
 * Nodes are re-pushed when their score improves, and stale entries are skipped on pop.
 */
class OpenList {
    private nodes: SearchNode[] = [];
    private keys: number[] = [];

    public isEmpty(): boolean {
        return this.nodes.length === 0;
    }

    public push(node: SearchNode, key: number): void {
        let i = this.nodes.length;
        this.nodes.push(node);
        this.keys.push(key);

        while (i > 0) {
            const parent = Math.floor((i - 1) / 2);
            if (this.keys[parent] <= key) {
                break;
            }

            this.nodes[i] = this.nodes[parent];
            this.keys[i] = this.keys[parent];
            i = parent;
        }

        this.nodes[i] = node;
        this.keys[i] = key;
    }

    public pop(): SearchNode {
        const top = this.nodes[0];
        const lastNode = this.nodes.pop()!;
        const lastKey = this.keys.pop()!;
        const count = this.nodes.length;
        if (count === 0) {
            return top;
        }

        let i = 0;
        while (true) {
            const left = i * 2 + 1;
            if (left >= count) {
                break;
            }

            const right = left + 1;
            const child = (right < count && this.keys[right] < this.keys[left]) ? right : left;
            if (this.keys[child] >= lastKey) {
                break;
            }

            this.nodes[i] = this.nodes[child];
            this.keys[i] = this.keys[child];
            i = child;
        }

        this.nodes[i] = lastNode;
        this.keys[i] = lastKey;
        return top;
    }
}

/**
 * The areas a path passes through, in order.
 * connections[i] and dirs[i] lead from areas[i] into areas[i + 1].
 */
interface Corridor {
    areas: NavArea[];
    connections: NavConnection[];
    dirs: number[];
}

function buildCorridor(endNode: SearchNode): Corridor {
    const nodes: SearchNode[] = [];
    let node: SearchNode | null = endNode;
    while (node !== null) {
        nodes.push(node);
        node = node.parent;
    }
    nodes.reverse();

    // Careful: Lua arrays can't hold nil, so the start node's empty connection must not be pushed.
    const corridor: Corridor = {areas: [nodes[0].area], connections: [], dirs: []};
    for (let i = 1; i < nodes.length; i++) {
        corridor.areas.push(nodes[i].area);
        corridor.connections.push(nodes[i].connection!);
        corridor.dirs.push(nodes[i].connectionDir);
    }

    return corridor;
}

/**
 * A* over the nav areas.
 */
function findCorridor(startArea: NavArea, startPos: Vector, endArea: NavArea, endPos: Vector): Corridor | null {
    const nodes = new Map<number, SearchNode>();
    const open = new OpenList();

    const startNode: SearchNode = {
        area: startArea,
        parent: null,
        connection: null,
        connectionDir: -1,
        x: startPos.x,
        y: startPos.y,
        z: startPos.z,
        g: 0,
        f: VectorDistance(startPos, endPos),
        closed: false,
    };
    nodes.set(startArea.getID(), startNode);
    open.push(startNode, startNode.f);

    while (!open.isEmpty()) {
        const current = open.pop();
        if (current.closed) {
            continue; // stale entry
        }

        if (current.area === endArea) {
            return buildCorridor(current);
        }

        current.closed = true;

        for (let dir = 0; dir < NAV_DIRECTION_COUNT; dir++) {
            for (const connection of current.area.getConnections(dir)) {
                const neighbor = connection.area;
                if (!neighbor) {
                    continue;
                }

                let node = nodes.get(neighbor.getID());
                if (node && node.closed) {
                    continue;
                }

                // Cross the portal at the point closest to where we entered the current area.
                const portal = getPortal(current.area, dir, connection);
                const rx = portal.right.x;
                const ry = portal.right.y;
                const portalX = portal.left.x - rx;
                const portalY = portal.left.y - ry;
                const portalLengthSq = portalX * portalX + portalY * portalY;
                let t = portalLengthSq > 0 ? ((current.x - rx) * portalX + (current.y - ry) * portalY) / portalLengthSq : 0;
                t = Math.max(0, Math.min(1, t));

                const exitX = rx + portalX * t;
                const exitY = ry + portalY * t;
                const exitZ = portal.right.z + (portal.left.z - portal.right.z) * t;
                let g = current.g + distance3(current.x, current.y, current.z, exitX, exitY, exitZ);

                let entryX = exitX;
                let entryY = exitY;
                let entryZ = exitZ;
                if (portal.hasGap) {
                    entryX = portal.entryRight.x + (portal.entryLeft.x - portal.entryRight.x) * t;
                    entryY = portal.entryRight.y + (portal.entryLeft.y - portal.entryRight.y) * t;
                    entryZ = portal.entryRight.z + (portal.entryLeft.z - portal.entryRight.z) * t;
                    g += distance3(exitX, exitY, exitZ, entryX, entryY, entryZ);
                }

                if (!node) {
                    node = {
                        area: neighbor,
                        parent: null,
                        connection: null,
                        connectionDir: -1,
                        x: 0,
                        y: 0,
                        z: 0,
                        g: Infinity,
                        f: Infinity,
                        closed: false,
                    };
                    nodes.set(neighbor.getID(), node);
                } else if (g >= node.g) {
                    continue;
                }

                node.parent = current;
                node.connection = connection;
                node.connectionDir = dir;
                node.x = entryX;
                node.y = entryY;
                node.z = entryZ;
                node.g = g;
                // Straight line to the goal. Exact for the goal area since areas are convex.
                node.f = g + distance3(entryX, entryY, entryZ, endPos.x, endPos.y, endPos.z);
                open.push(node, node.f);
            }
        }
    }

    return null;
}

/**
 * Funnel this, funnel that, optimize path.
 * http://digestingduck.blogspot.com/2010/03/simple-stupid-funnel-algorithm.html
 *
 * The first and last portals must be the start and end points.
 * The path only turns at portal corners, so the result is the shortest path through the corridor.
 */
function stringPull(lefts: Vector[], rights: Vector[]): Vector[] {
    const portalCount = lefts.length;
    const points: Vector[] = [lefts[0]];

    let apex = lefts[0];
    let left = lefts[0];
    let right = rights[0];
    let apexIndex = 0;
    let leftIndex = 0;
    let rightIndex = 0;

    // Every restart adds a point, so this is generous. It's only here to guard against degenerate geometry.
    let iterationsLeft = portalCount * portalCount + 16;

    let i = 1;
    while (i < portalCount && iterationsLeft-- > 0) {
        const newLeft = lefts[i];
        const newRight = rights[i];

        // Narrow the right side of the funnel
        if (cross2D(apex, right, newRight) >= 0) {
            if (isSamePoint(apex, right) || cross2D(apex, left, newRight) < 0) {
                right = newRight;
                rightIndex = i;
            } else {
                // Right crossed over left, so the path has to turn at the left corner
                points.push(left);
                apex = left;
                apexIndex = leftIndex;
                right = apex;
                rightIndex = apexIndex;
                i = apexIndex + 1;
                continue;
            }
        }

        // Narrow the left side of the funnel
        if (cross2D(apex, left, newLeft) <= 0) {
            if (isSamePoint(apex, left) || cross2D(apex, right, newLeft) > 0) {
                left = newLeft;
                leftIndex = i;
            } else {
                // Left crossed over right, so the path has to turn at the right corner
                points.push(right);
                apex = right;
                apexIndex = rightIndex;
                left = apex;
                leftIndex = apexIndex;
                i = apexIndex + 1;
                continue;
            }
        }

        i++;
    }

    const end = lefts[portalCount - 1];
    if (!isSamePoint(points[points.length - 1], end)) {
        points.push(end);
    }

    return points;
}

/**
 * Adds a portal to the funnel, pulling in the ends that are against a wall so the path keeps its distance.
 * Ends out on open floor are left alone, otherwise paths would weave between area corners.
 */
function addPortal(lefts: Vector[], rights: Vector[], left: Vector, right: Vector, leftIsWall: boolean, rightIsWall: boolean, margin: number): void {
    const width = distance2D(left, right);
    let leftShrink = leftIsWall ? margin : 0;
    let rightShrink = rightIsWall ? margin : 0;
    const totalShrink = leftShrink + rightShrink;
    if (totalShrink <= 0 || width < 1e-3) {
        lefts.push(left);
        rights.push(right);
        return;
    }

    // Narrow portal. Squeeze it down to a point instead of flipping it inside out.
    if (totalShrink > width) {
        leftShrink = leftShrink * width / totalShrink;
        rightShrink = rightShrink * width / totalShrink;
    }

    lefts.push(VectorLerp(leftShrink / width, left, right));
    rights.push(VectorLerp(rightShrink / width, right, left));
}

function buildPath(corridor: Corridor, startPos: Vector, endPos: Vector, margin: number): Vector[] {
    const lefts: Vector[] = [startPos];
    const rights: Vector[] = [startPos];

    for (let i = 1; i < corridor.areas.length; i++) {
        const portal = getPortal(corridor.areas[i - 1], corridor.dirs[i - 1], corridor.connections[i - 1]);
        addPortal(lefts, rights, portal.left, portal.right, portal.leftIsWall, portal.rightIsWall, margin);

        if (portal.hasGap) {
            addPortal(lefts, rights, portal.entryLeft, portal.entryRight, portal.entryLeftIsWall, portal.entryRightIsWall, margin);
        }
    }

    lefts.push(endPos);
    rights.push(endPos);

    return stringPull(lefts, rights);
}

/**
 * Finds a walkable path between two positions.
 * The first point is always startPos. The last point is endPos, clamped onto the nav mesh.
 * Returns an empty array if there's no path.
 *
 * @param margin How far to keep away from walls and corners.
 */
export function findPath(startPos: Vector, endPos: Vector, margin: number = 10): Vector[] {
    const startArea = TheNavMesh.getAreaByPosition(startPos) || TheNavMesh.getClosestArea(startPos);
    const endArea = TheNavMesh.getAreaByPosition(endPos) || TheNavMesh.getClosestArea(endPos);
    if (!startArea || !endArea) {
        return [];
    }

    // Clamp both ends onto the mesh so we never try to walk into a wall.
    const meshStart = startArea.getClosestPoint(startPos);
    const meshEnd = endArea.getClosestPoint(endPos);

    let points: Vector[];
    if (startArea === endArea) {
        // Areas are convex. Straight line.
        points = [meshStart, meshEnd];
    } else {
        const corridor = findCorridor(startArea, meshStart, endArea, meshEnd);
        if (!corridor) {
            return [];
        }

        points = buildPath(corridor, meshStart, meshEnd, margin);
    }

    // Copy the points so callers can't modify the cached portal vectors.
    const path: Vector[] = [Vector(startPos.x, startPos.y, startPos.z)];
    if (distance2D(startPos, meshStart) > OFF_MESH_TOLERANCE) {
        path.push(Vector(meshStart.x, meshStart.y, meshStart.z));
    }

    for (let i = 1; i < points.length; i++) {
        const point = points[i];
        const isLast = i === points.length - 1;
        if (distance2D(path[path.length - 1], point) < POINT_MERGE_DISTANCE) {
            if (isLast && path.length > 1) {
                path[path.length - 1] = Vector(point.x, point.y, point.z);
            }
            continue;
        }

        path.push(Vector(point.x, point.y, point.z));
    }

    if (path.length === 1) {
        path.push(Vector(meshEnd.x, meshEnd.y, meshEnd.z));
    }

    return path;
}
