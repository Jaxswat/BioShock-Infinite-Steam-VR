import LizComponent from "./LizComponent";
import Elizabeth from "../Elizabeth";
import Timer from "../../../utils/Timer";
import { LizDebug } from "../lizDebug";

/**
 * Component that tracks the player's abandonment of Elizabeth
 */
export default class AbandonComponent extends LizComponent {
	private readonly maxAbandonSeconds = 3;
	private readonly maxAbandonDistance = 1000;
	private abandonTimer: Timer;

	public constructor(liz: Elizabeth) {
		super(liz);
		this.abandonTimer = new Timer(this.maxAbandonSeconds);
	}

	public update(delta: number) {
		if (!LizDebug.isFollowEnabled()) {
			return;
		}

		if (this.liz.getPlayerDistance() > this.maxAbandonDistance && !this.liz.isPlayerLooking()) {
			this.abandonTimer.tick(delta);
		} else {
			this.abandonTimer.resetTime();
		}

		if (this.abandonTimer.isDone()) {
			this.abandonTimer.reset();
			this.liz.getEntity().SetAbsOrigin(this.liz.getFloorNearPlayer(-100, 50));
			this.liz.onAbandon();
		}
	}
}
