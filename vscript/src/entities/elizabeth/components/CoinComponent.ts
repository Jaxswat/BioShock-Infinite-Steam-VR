import LizComponent from "./LizComponent";
import Elizabeth from "../Elizabeth";
import { LizPoint } from "../lizPoints";
import { LizTagClass } from "../lizEnums";

interface TrackedCoin {
	entity: CBaseEntity;
	point: LizPoint | null;
	idleTime: number;
}

/**
 * Keeps track of coins in the world. Coins left lying around go back where they came from,
 * and coins the player holds at their waist get pocketed.
 */
export default class CoinComponent extends LizComponent {
	private readonly resetSeconds = 30;
	private readonly displacedDistance = 8;
	// Pocket zone: within pocketRadius of the headset sideways, and between these fractions of its height
	// off the floor, so it works standing or seated
	private readonly pocketRadius = 22;
	private readonly pocketMinFraction = 0.15;
	private readonly pocketMaxFraction = 0.65;
	private readonly pocketSound = "coin_collect";

	private coins: TrackedCoin[];
	private pocketedCount: number;

	public constructor(liz: Elizabeth) {
		super(liz);
		this.coins = [];
		this.pocketedCount = 0;
	}

	/**
	 * Starts tracking every money point in the map
	 */
	public trackMapCoins() {
		for (const point of this.liz.getPoints().getPoints()) {
			if (point.tagClass === LizTagClass.Money && point.isProp) {
				this.track(point.entity, point);
			}
		}
	}

	public track(entity: CBaseEntity, point: LizPoint | null) {
		for (const coin of this.coins) {
			if (coin.entity === entity) {
				return;
			}
		}

		this.coins.push({ entity: entity, point: point, idleTime: 0 });
	}

	public update(delta: number): void {
		for (let i = this.coins.length - 1; i >= 0; i--) {
			const coin = this.coins[i];
			if (!IsValidEntity(coin.entity)) {
				this.coins.splice(i, 1);
				continue;
			}

			// In her hand
			if (coin.entity.GetMoveParent() === this.liz.getEntity()) {
				coin.idleTime = 0;
				continue;
			}

			const hand = GetHandHoldingEntity(coin.entity);
			if (hand !== null) {
				coin.idleTime = 0;
				if (!this.liz.isWaitingForCatch(coin.entity) && this.isAtWaist(coin.entity.GetAbsOrigin(), hand.GetPlayer())) {
					this.pocket(i, hand);
				}
				continue;
			}

			if (!this.isDisplaced(coin)) {
				coin.idleTime = 0;
				continue;
			}

			coin.idleTime += delta;
			if (coin.idleTime > this.resetSeconds) {
				this.reset(coin);
				if (coin.point === null) {
					this.coins.splice(i, 1);
				}
			}
		}
	}

	private isDisplaced(coin: TrackedCoin): boolean {
		return coin.point === null || VectorDistance(coin.entity.GetAbsOrigin(), coin.point.position) > this.displacedDistance;
	}

	private isAtWaist(position: Vector, player: CBasePlayer): boolean {
		const hmd = player.GetHMDAvatar();
		if (hmd === null) {
			return false;
		}

		const eyes = hmd.GetAbsOrigin();
		const floorZ = player.GetAbsOrigin().z;
		const headHeight = eyes.z - floorZ;
		const height = position.z - floorZ;
		const flatDistance = Vector(position.x - eyes.x, position.y - eyes.y, 0).Length();
		return flatDistance < this.pocketRadius
			&& height > headHeight * this.pocketMinFraction
			&& height < headHeight * this.pocketMaxFraction;
	}

	private pocket(index: number, hand: CPropVRHand) {
		const coin = this.coins[index];
		this.coins.splice(index, 1);

		EmitSoundOnClient(this.pocketSound, hand.GetPlayer());
		hand.FireHapticPulse(1);
		UTIL_Remove(coin.entity);

		this.pocketedCount++;
		this.liz.onCoinPocketed(this.pocketedCount);
	}

	/**
	 * Puts a map coin back where it started. Coins she pulled out of her pocket just go away.
	 */
	private reset(coin: TrackedCoin) {
		coin.idleTime = 0;
		if (coin.point === null) {
			UTIL_Remove(coin.entity);
			return;
		}

		const angles = coin.point.angles;
		coin.entity.SetAbsOrigin(coin.point.position);
		coin.entity.SetAngles(angles.x, angles.y, angles.z);
		coin.entity.SetVelocity(Vector(0, 0, 0));
		coin.entity.SetAngularVelocity(0, 0, 0);
		this.liz.getPoints().markUsed(coin.point);
	}
}
