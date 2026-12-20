import { LizChoreoSequence, LizTagClass, LizVisitMode } from "./lizEnums";
import { TheNavMesh } from "../../navigation/NavMesh";
import { LineTrace } from "../../utils/Trace";

export interface LizPoint {
	tagClass: LizTagClass;
	entity: CBaseEntity;
	isProp: boolean;
	position: Vector;
	angles: QAngle;
	cooldown: number;
	weight: number;
	lastUsedTime: number;
	lastPointOutTime: number;
	standSpot: Vector | null;
	standSpotFrom: Vector | null;
}

export interface LizInterestPoint extends LizPoint {
	interest: number;
	sentiment: number;
	smelly: boolean;
	visit: LizVisitMode;
	reach: number;
	noticeDistance: number;
	comment: number;
	lookCooldown: number;
	lastLookTime: number;
	commented: boolean;
}

export interface LizChoreoPoint extends LizPoint {
	sequenceName: string;
	activateDistance: number;
	duration: number;
	ambient: boolean;
}

const choreoPrefix = "liz_choreo_";

const choreoSequences: { [key in LizChoreoSequence]: { name: string, ambient: boolean } } = {
	[LizChoreoSequence.Dancing]: { name: "dancing", ambient: false },
	[LizChoreoSequence.WallLean]: { name: "wall_lean_idle", ambient: true },
	[LizChoreoSequence.SwayLookBack]: { name: "swaying_looking_back", ambient: true },
	[LizChoreoSequence.CottonCandy]: { name: "cotton_candy_idle", ambient: true },
};

const defaultCooldowns: { [key in LizTagClass]?: number } = {
	[LizTagClass.Interest]: 240,
	[LizTagClass.Money]: 600,
	[LizTagClass.Choreo]: 300,
};

// How far from walkable floor something can sit, vertically, and still be within reach
const reachMinHeight = -16;
const reachMaxHeight = 72;
// Where she stands relative to the thing she's visiting
const standOffDistance = 30;
// Anything the sight trace hits this close to an info_target counts as seeing it
const sightTolerance = 6;
// Points noticeable from this far are scenery and get a longer look cooldown
const farNoticeDistance = 1500;
// Lean points find the nearest wall by tracing out in this many directions at this height
const wallTraceDirections = 8;
const wallTraceHeight = 32;
const wallTraceDistance = 96;

export class LizPoints {
	private points: LizPoint[];

	public constructor() {
		this.points = [];
	}

	/**
	 * Finds every entity in the map tagged with a liz_class
	 */
	public scan() {
		this.points = [];

		let entity: CBaseEntity | null = Entities.First();
		while (entity !== null) {
			const tagClass = entity.Attribute_GetIntValue("liz_class", 0) as LizTagClass;
			const point = this.createPoint(entity, tagClass);
			if (point !== null) {
				this.points.push(point);
				if (!point.isProp) {
					this.getStandSpot(point);
				}
			}

			entity = Entities.Next(entity);
		}

		print("[LizPoints] found " + this.points.length + " points");
	}

	private createPoint(entity: CBaseEntity, tagClass: LizTagClass): LizPoint | null {
		if (tagClass !== LizTagClass.Interest && tagClass !== LizTagClass.Money && tagClass !== LizTagClass.Choreo) {
			return null;
		}

		const point: LizPoint = {
			tagClass: tagClass,
			entity: entity,
			isProp: entity.GetClassname() !== "info_target",
			position: entity.GetAbsOrigin(),
			angles: entity.GetAngles(),
			cooldown: entity.Attribute_GetFloatValue("liz_cooldown", defaultCooldowns[tagClass] || 300),
			weight: 1,
			lastUsedTime: -1,
			lastPointOutTime: -1,
			standSpot: null,
			standSpotFrom: null,
		};

		if (tagClass === LizTagClass.Interest) {
			const interestPoint = point as LizInterestPoint;
			interestPoint.smelly = entity.Attribute_GetIntValue("liz_smelly", entity.Attribute_GetIntValue("liz_curious_smelly", 0)) === 1;
			interestPoint.interest = entity.Attribute_GetFloatValue("liz_interest", 0.5);
			interestPoint.sentiment = entity.Attribute_GetFloatValue("liz_sentiment", entity.Attribute_GetFloatValue("liz_curious_sentiment", interestPoint.smelly ? 0.15 : 0.5));
			interestPoint.visit = entity.Attribute_GetIntValue("liz_visit", LizVisitMode.Auto) as LizVisitMode;
			interestPoint.reach = entity.Attribute_GetFloatValue("liz_reach", 48);
			interestPoint.noticeDistance = entity.Attribute_GetFloatValue("liz_notice_distance", interestPoint.smelly ? 120 : 600);
			interestPoint.comment = entity.Attribute_GetIntValue("liz_comment", 0);
			interestPoint.lookCooldown = entity.Attribute_GetFloatValue("liz_look_cooldown", interestPoint.noticeDistance > farNoticeDistance ? 240 : 90);
			interestPoint.lastLookTime = -1;
			interestPoint.commented = false;
			interestPoint.weight = interestPoint.interest;
		} else if (tagClass === LizTagClass.Choreo) {
			const choreoPoint = point as LizChoreoPoint;
			const sequence = choreoSequences[entity.Attribute_GetIntValue("liz_choreo_sequence", 0) as LizChoreoSequence];
			if (sequence !== undefined) {
				choreoPoint.sequenceName = sequence.name;
			} else if (entity.GetName().startsWith(choreoPrefix)) {
				choreoPoint.sequenceName = entity.GetName().substring(choreoPrefix.length);
			} else {
				print("[LizPoints] choreo point " + entity.GetName() + " has no liz_choreo_sequence, skipping");
				return null;
			}

			const defaultAmbient = sequence !== undefined ? sequence.ambient : false;
			choreoPoint.ambient = entity.Attribute_GetIntValue("liz_choreo_ambient", defaultAmbient ? 1 : 0) === 1;
			choreoPoint.activateDistance = entity.Attribute_GetFloatValue("liz_choreo_activate_distance", 100);
			choreoPoint.duration = entity.Attribute_GetFloatValue("liz_choreo_duration", 0);
			choreoPoint.weight = entity.Attribute_GetFloatValue("liz_weight", 1);
			if (choreoPoint.ambient && !entity.HasAttribute("liz_cooldown")) {
				choreoPoint.cooldown = 90;
			}

			const snapToWall = entity.Attribute_GetIntValue("liz_choreo_wall", choreoPoint.sequenceName === "wall_lean_idle" ? 1 : 0) === 1;
			if (snapToWall && !this.snapToWall(choreoPoint, entity.Attribute_GetFloatValue("liz_wall_offset", 16))) {
				print("[LizPoints] no wall found near lean point " + entity.GetName());
			}
		}

		return point;
	}

	/**
	 * Moves a point up against the nearest wall, facing away from it. Done once at startup
	 * so lean points only have to be dropped somewhere near a wall.
	 */
	private snapToWall(point: LizPoint, wallOffset: number): boolean {
		const floorTrace = new LineTrace(addVector(point.position, Vector(0, 0, 16)), subVector(point.position, Vector(0, 0, 128)));
		const floorResult = floorTrace.run();
		const floor = floorResult.hasHit() ? floorResult.getHitPosition() : point.position;
		const origin = addVector(floor, Vector(0, 0, wallTraceHeight));

		let bestFraction = 2;
		let bestHit: Vector | null = null;
		let bestNormal: Vector | null = null;
		for (let i = 0; i < wallTraceDirections; i++) {
			const angle = (i / wallTraceDirections) * Math.PI * 2;
			const direction = Vector(Math.cos(angle), Math.sin(angle), 0);
			const result = new LineTrace(origin, addVector(origin, mulVector(direction, wallTraceDistance as Vector))).run();
			if (result.hasHit() && result.getFraction() < bestFraction) {
				bestFraction = result.getFraction();
				bestHit = result.getHitPosition();
				bestNormal = result.getHitNormal();
			}
		}

		if (bestHit === null || bestNormal === null) {
			return false;
		}

		const normal = Vector(bestNormal.x, bestNormal.y, 0).Normalized();
		const position = addVector(bestHit, mulVector(normal, wallOffset as Vector));
		point.position = Vector(position.x, position.y, floor.z);
		point.angles = QAngle(0, Rad2Deg(Math.atan2(normal.y, normal.x)), 0);
		return true;
	}

	public getPoints(): LizPoint[] {
		return this.points;
	}

	/**
	 * Current position of the point. Props get knocked around, so they're read live.
	 */
	public getPosition(point: LizPoint): Vector {
		if (point.isProp && IsValidEntity(point.entity)) {
			return point.entity.GetAbsOrigin();
		}

		return point.position;
	}

	public isValid(point: LizPoint): boolean {
		return !point.isProp || IsValidEntity(point.entity);
	}

	public isHeld(point: LizPoint): boolean {
		return point.isProp && IsValidEntity(point.entity) && GetHandHoldingEntity(point.entity) !== null;
	}

	public isAvailable(point: LizPoint): boolean {
		if (!this.isValid(point)) {
			return false;
		}

		return point.lastUsedTime < 0 || Time() - point.lastUsedTime >= point.cooldown;
	}

	public isLookAvailable(point: LizInterestPoint): boolean {
		if (!this.isValid(point)) {
			return false;
		}

		return point.lastLookTime < 0 || Time() - point.lastLookTime >= point.lookCooldown;
	}

	public markUsed(point: LizPoint) {
		point.lastUsedTime = Time();
	}

	public markLooked(point: LizInterestPoint) {
		point.lastLookTime = Time();
	}

	/**
	 * Pointing something out has its own cooldown, so it doesn't stop her fetching it later
	 */
	public markPointedOut(point: LizPoint) {
		point.lastPointOutTime = Time();
	}

	public isPointOutAvailable(point: LizPoint): boolean {
		return point.lastPointOutTime < 0 || Time() - point.lastPointOutTime >= point.cooldown;
	}

	public resetCooldowns() {
		for (const point of this.points) {
			point.lastUsedTime = -1;
			point.lastPointOutTime = -1;
			if (point.tagClass === LizTagClass.Interest) {
				(point as LizInterestPoint).lastLookTime = -1;
			}
		}
	}

	/**
	 * Nearest walkable spot to the point. Cached until a prop moves.
	 */
	public getStandSpot(point: LizPoint): Vector | null {
		const position = this.getPosition(point);
		if (point.standSpotFrom !== null && VectorDistance(point.standSpotFrom, position) < 8) {
			return point.standSpot;
		}

		point.standSpot = getClosestNavPoint(position);
		point.standSpotFrom = position;
		return point.standSpot;
	}

	/**
	 * True if she could reach out and touch it from walkable floor
	 */
	public isReachable(point: LizPoint, reach: number): boolean {
		const standSpot = this.getStandSpot(point);
		if (standSpot === null) {
			return false;
		}

		const position = this.getPosition(point);
		const height = position.z - standSpot.z;
		const gap = Vector(position.x - standSpot.x, position.y - standSpot.y, 0).Length();
		return gap <= reach && height >= reachMinHeight && height <= reachMaxHeight;
	}

	public isVisitable(point: LizInterestPoint): boolean {
		if (point.visit === LizVisitMode.Never || this.isHeld(point)) {
			return false;
		}

		if (point.visit === LizVisitMode.Always) {
			return this.getStandSpot(point) !== null;
		}

		return !point.smelly && point.interest >= 0.5 && this.isReachable(point, point.reach);
	}

	/**
	 * Where she should stand to look at the point, approaching from the given side
	 */
	public getVisitSpot(point: LizPoint, from: Vector): Vector | null {
		const position = this.getPosition(point);
		const away = Vector(from.x - position.x, from.y - position.y, 0);
		const offset = away.Length() > 1 ? mulVector(away.Normalized(), standOffDistance as Vector) : Vector(0, 0, 0);
		return getClosestNavPoint(addVector(position, offset));
	}

	/**
	 * Line of sight from eyes to the point. Hitting the prop itself, or anything right next to the point, counts.
	 */
	public canSee(point: LizPoint, eyes: Vector, ignore: CBaseEntity, tolerance: number = sightTolerance): boolean {
		const position = this.getPosition(point);
		const trace = new LineTrace(eyes, position);
		trace.setIgnoreEntity(ignore);
		const result = trace.run();
		if (!result.hasHit()) {
			return true;
		}

		if (point.isProp && result.getEntityHit() === point.entity) {
			return true;
		}

		return VectorDistance(result.getHitPosition(), position) <= tolerance;
	}

	/**
	 * Nearest available point of a class within maxDistance of origin
	 */
	public findNearest<T extends LizPoint>(tagClass: LizTagClass, origin: Vector, maxDistance: number, filter?: (point: T) => boolean): T | null {
		let nearestPoint: T | null = null;
		let nearestDistance = maxDistance;
		for (const point of this.points) {
			if (point.tagClass !== tagClass || !this.isAvailable(point)) {
				continue;
			}

			const distance = VectorDistance(this.getPosition(point), origin);
			if (distance < nearestDistance && (filter === undefined || filter(point as T))) {
				nearestPoint = point as T;
				nearestDistance = distance;
			}
		}

		return nearestPoint;
	}

	/**
	 * Random available point of a class within maxDistance of origin.
	 * Closer points, heavier weights, and points she's never used are more likely.
	 * filter runs on every candidate so keep it cheap; verify only runs on the picks, for things like traces.
	 */
	public pickRandom<T extends LizPoint>(tagClass: LizTagClass, origin: Vector, maxDistance: number, filter?: (point: T) => boolean, verify?: (point: T) => boolean, bonus?: (point: T) => number): T | null {
		const candidates: T[] = [];
		const weights: number[] = [];
		let totalWeight = 0;

		for (const point of this.points) {
			if (point.tagClass !== tagClass || point.weight <= 0 || !this.isAvailable(point)) {
				continue;
			}

			const distance = VectorDistance(this.getPosition(point), origin);
			if (distance >= maxDistance || (filter !== undefined && !filter(point as T))) {
				continue;
			}

			const closeness = Math.max(1 - distance / maxDistance, 0.1);
			const novelty = point.lastUsedTime < 0 ? 2 : 1;
			const weight = point.weight * closeness * novelty * (bonus !== undefined ? bonus(point as T) : 1);

			candidates.push(point as T);
			weights.push(weight);
			totalWeight += weight;
		}

		return pickWeighted(candidates, weights, totalWeight, verify);
	}
}

/**
 * Closest point on the nav mesh. Tries the area right under the position first, since searching every area is slow.
 */
export function getClosestNavPoint(position: Vector): Vector | null {
	const area = TheNavMesh.getAreaByPosition(position) || TheNavMesh.getClosestArea(position);
	return area !== null ? area.getClosestPoint(position) : null;
}

/**
 * Weighted random pick. Tries a few times if verify rejects a candidate.
 */
export function pickWeighted<T>(candidates: T[], weights: number[], totalWeight: number, verify?: (candidate: T) => boolean, maxTries: number = 4): T | null {
	for (let attempt = 0; attempt < maxTries && candidates.length > 0; attempt++) {
		let index = candidates.length - 1;
		let roll = RandomFloat(0, totalWeight);
		for (let i = 0; i < candidates.length; i++) {
			roll -= weights[i];
			if (roll <= 0) {
				index = i;
				break;
			}
		}

		const candidate = candidates[index];
		if (verify === undefined || verify(candidate)) {
			return candidate;
		}

		totalWeight -= weights[index];
		candidates.splice(index, 1);
		weights.splice(index, 1);
	}

	return null;
}
