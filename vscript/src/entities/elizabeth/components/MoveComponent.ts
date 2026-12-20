import LizComponent from "./LizComponent";
import Elizabeth from "../Elizabeth";
import {LineTrace} from "../../../utils/Trace";
import {findPath} from "../../../navigation/PathFinding";
import { LookBehavior } from "./LookAtComponent";
import { TheNavMesh } from "../../../navigation/NavMesh";

export default class MoveComponent extends LizComponent {
	private readonly runSpeed: number = 70;
	private readonly speedLerpFactor: number = 10;
	private readonly turnSpeed: number = 6;
	// How close the player can be in front of her before she stops and waits, then steps around
	private readonly personalSpace: number = 30;
	private readonly blockedSeconds: number = 0.8;
	private readonly detourDistance: number = 48;
	// A detour can't be further below her than this, so she never steps off a ledge to get around
	private readonly detourMaxDrop: number = 32;

	private targetPosition: Vector;
	private destination: Vector;
	private currentSpeed: number;
	private targetSpeed: number;

	private path: Vector[];
	private currentPathIndex: number;
	private faceYaw: number | null;
	private blockedTime: number;

	public constructor(liz: Elizabeth) {
		super(liz);
		this.targetPosition = this.liz.getPosition();
		this.destination = this.targetPosition;
		this.currentSpeed = 0;
		this.targetSpeed = 0;

		this.path = [];
		this.currentPathIndex = 0;
		this.faceYaw = null;
		this.blockedTime = 0;
	}

	public updatePose(delta: number): void {
		const entity = this.liz.getEntity();
		const currentPos = this.liz.getPosition();

		if (this.currentPathIndex < this.path.length) {
			const targetPos = this.path[this.currentPathIndex];
			const posSub = subVector(targetPos, currentPos);
			posSub.z = 0; // no flying bruv.
			const direction = posSub.Normalized();
			const distance = posSub.Length();

			this.currentSpeed = Lerp(this.speedLerpFactor * delta, this.currentSpeed, this.targetSpeed);
			if (this.currentSpeed === 0) {
				return;
			}

			if (this.isPlayerInTheWay(currentPos, direction, delta)) {
				return;
			}

			const speed = this.currentSpeed * delta;
			const nextPos = addVector(currentPos, mulVector(direction, speed as Vector));

			const traceStart = Vector(nextPos.x, nextPos.y, entity.GetCenter().z);
			const floorTrace = new LineTrace(traceStart, subVector(traceStart, Vector(0, 0, 1000)));
			floorTrace.setIgnoreEntity(entity);
			const floorTraceResult = floorTrace.run();
			if (floorTraceResult.hasHit()) {
				nextPos.z = floorTraceResult.getHitPosition().z;
			}

			this.liz.setSequence("trotting_running");
			entity.SetAbsOrigin(nextPos);

			if (distance < 10) {
				this.currentPathIndex++;
				if (this.currentPathIndex < this.path.length) {
					this.targetPosition = this.path[this.currentPathIndex];
					this.liz.getLookAt().setTargetPosition(addVector(this.targetPosition, Vector(0, 0, this.liz.getHeadOffset())), LookBehavior.NATURAL);
				} else {
					// Keep looking the way she was going until the state decides what's next
					const ahead = addVector(this.liz.getEyePosition(), mulVector(entity.GetForwardVector(), 300 as Vector));
					this.liz.getLookAt().setTargetPosition(ahead, LookBehavior.NATURAL);
					this.stop();
				}
			} else {
				this.turnTowardsYaw(getYaw(direction), 10 * delta);
			}
		} else if (this.faceYaw !== null) {
			if (this.turnTowardsYaw(this.faceYaw, this.turnSpeed * delta)) {
				this.faceYaw = null;
			}
		}
	}

	/**
	 * Waits if the player is standing in her path, and after a moment walks around them
	 */
	private isPlayerInTheWay(currentPos: Vector, direction: Vector, delta: number): boolean {
		const playerFeet = this.liz.getPlayerFeet();
		const toPlayer = subVector(playerFeet, currentPos);
		toPlayer.z = 0;

		if (toPlayer.Length() > this.personalSpace || direction.Dot(toPlayer.Normalized()) < 0.3) {
			this.blockedTime = 0;
			return false;
		}

		this.blockedTime += delta;
		if (this.blockedTime < this.blockedSeconds) {
			this.liz.setSequence("standing_idle");
			return true;
		}

		// Go around on the side the player isn't on
		this.blockedTime = 0;
		const side = Vector(-direction.y, direction.x, 0);
		const sign = side.Dot(toPlayer) > 0 ? -1 : 1;
		const detour = this.getDetour(playerFeet, side, sign) || this.getDetour(playerFeet, side, -sign);
		if (detour === null) {
			// No room either side, so keep waiting
			return true;
		}

		this.path.splice(this.currentPathIndex, 0, detour);
		return false;
	}

	private getDetour(playerFeet: Vector, side: Vector, sign: number): Vector | null {
		const detour = addVector(playerFeet, mulVector(side, (this.detourDistance * sign) as Vector));
		const area = TheNavMesh.getAreaByPosition(detour, this.detourMaxDrop);
		return area !== null ? area.getClosestPoint(detour) : null;
	}

	/**
	 * Rotates part of the way towards a yaw, the short way round. Returns true once facing it.
	 */
	private turnTowardsYaw(yaw: number, t: number): boolean {
		const entity = this.liz.getEntity();
		const currentYaw = entity.GetAngles().y;
		const diff = AngleDiff(yaw, currentYaw);
		if (Math.abs(diff) < 1) {
			return true;
		}

		entity.SetAbsAngles(0, currentYaw + diff * Math.min(t, 1), 0);
		return false;
	}

	/**
	 * Turns her body to face a position. Only applies while standing still.
	 */
	public faceTowards(position: Vector, instant: boolean = false) {
		const direction = subVector(position, this.liz.getPosition());
		if (Vector(direction.x, direction.y, 0).Length() < 1) {
			return;
		}

		const yaw = getYaw(direction);
		if (instant) {
			this.liz.getEntity().SetAbsAngles(0, yaw, 0);
			this.faceYaw = null;
		} else {
			this.faceYaw = yaw;
		}
	}

	public isMoving(): boolean {
		return this.currentPathIndex < this.path.length;
	}

	public moveTo(position: Vector): boolean {
		return this.followPath(findPath(this.liz.getPosition(), position));
	}

	/**
	 * Walks a path from findPath that starts where she's standing
	 */
	public followPath(path: Vector[]): boolean {
		if (path.length === 0) {
			return false;
		}

		this.path = path;
		this.faceYaw = null;
		this.currentPathIndex = path.length > 1 ? 1 : 0;
		this.targetPosition = path[this.currentPathIndex];
		this.destination = path[path.length - 1];
		this.targetSpeed = this.runSpeed;

		this.liz.getLookAt().setTargetPosition(addVector(this.targetPosition, Vector(0, 0, this.liz.getHeadOffset())), LookBehavior.NATURAL);
		return true;
	}

	public stop(): void {
		this.liz.setSequence("standing_idle");
		this.targetSpeed = 0;
		this.currentSpeed = 0;
		this.path = [];
		this.currentPathIndex = 0;
	}

	public isAtTarget(): boolean {
		const offset = subVector(this.destination, this.liz.getPosition());
		return offset.Length2D() < 10;
	}
}

/**
 * Yaw in degrees that faces along a direction
 */
function getYaw(direction: Vector): number {
	return Rad2Deg(Math.atan2(direction.y, direction.x));
}
