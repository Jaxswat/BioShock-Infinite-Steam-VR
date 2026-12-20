import {NavArea} from "./NavArea";

// Size of the buckets used to speed up position lookups.
const GRID_CELL_SIZE = 256;

// How far above a position an area's surface can be and still count as "under" it.
// Area corners are sampled heights, so the surface can sit a little above an entity's origin on slopes and steps.
const STEP_HEIGHT = 18;

// How far below a position we look for an area. Matches the Source default.
const BENEATH_LIMIT = 120;

class NavMesh {
    private areas: Map<number, NavArea>;
    private grid: Map<number, NavArea[]> | null;

    public constructor() {
        this.areas = new Map();
        this.grid = null;
    }

    public addArea(area: NavArea): void {
        this.areas.set(area.getID(), area);
        this.grid = null;
    }

    /**
     * Updates the pointers in the connected areas to reference the referenced area object
     */
    public applyAreaReferences() {
        this.areas.forEach(area => {
            const directions = area.getConnectionDirs();
            directions.forEach(direction => {
                direction.forEach(connection => {
                    const connectedAreaID = connection.area as any as number;
                    connection.area = this.getAreaByID(connectedAreaID)!;
                });
            });
        });
    }

    public getAreas() {
        return this.areas.values();
    }

    public getAreaByID(id: number): NavArea | null {
        return this.areas.get(id) || null;
    }

    /**
     * Finds the area under the given position.
     * If areas overlap in XY (stairs, multiple floors), the one with its surface closest to the position wins.
     */
    public getAreaByPosition(position: Vector, beneathLimit: number = BENEATH_LIMIT): NavArea | null {
        const cell = this.getGrid().get(this.cellKey(this.toCell(position.x), this.toCell(position.y)));
        if (!cell) {
            return null;
        }

        let bestArea: NavArea | null = null;
        let bestDeltaZ = Infinity;
        for (const area of cell) {
            if (!area.isPointInArea(position, false)) {
                continue;
            }

            const deltaZ = position.z - area.getZ(position.x, position.y);
            if (deltaZ < -STEP_HEIGHT || deltaZ > beneathLimit) {
                continue;
            }

            if (Math.abs(deltaZ) < bestDeltaZ) {
                bestArea = area;
                bestDeltaZ = Math.abs(deltaZ);
            }
        }

        return bestArea;
    }

    /**
     * Finds the area with the closest point to the given position.
     * Isolated areas are skipped since nothing can path to or from them.
     */
    public getClosestArea(position: Vector): NavArea | null {
        let closestArea: NavArea | null = null;
        let closestDistance = Infinity;

        for (const area of this.areas.values()) {
            if (!area.hasConnections()) {
                continue;
            }

            const distance = VectorDistanceSq(area.getClosestPoint(position), position);
            if (distance < closestDistance) {
                closestArea = area;
                closestDistance = distance;
            }
        }

        return closestArea;
    }

    private toCell(coord: number): number {
        return Math.floor(coord / GRID_CELL_SIZE);
    }

    private cellKey(cellX: number, cellY: number): number {
        // Cell coords stay well within +/-2048 for any map that fits in Source's +/-16384 limits.
        return (cellX + 2048) * 4096 + (cellY + 2048);
    }

    private getGrid(): Map<number, NavArea[]> {
        if (this.grid) {
            return this.grid;
        }

        const grid = new Map<number, NavArea[]>();
        for (const area of this.areas.values()) {
            let minX = Infinity;
            let minY = Infinity;
            let maxX = -Infinity;
            let maxY = -Infinity;
            for (const corner of area.getPolygon()) {
                minX = Math.min(minX, corner.x);
                minY = Math.min(minY, corner.y);
                maxX = Math.max(maxX, corner.x);
                maxY = Math.max(maxY, corner.y);
            }

            for (let cellX = this.toCell(minX); cellX <= this.toCell(maxX); cellX++) {
                for (let cellY = this.toCell(minY); cellY <= this.toCell(maxY); cellY++) {
                    const key = this.cellKey(cellX, cellY);
                    let cell = grid.get(key);
                    if (!cell) {
                        cell = [];
                        grid.set(key, cell);
                    }
                    cell.push(area);
                }
            }
        }

        this.grid = grid;
        return grid;
    }
}

export const TheNavMesh = new NavMesh();
