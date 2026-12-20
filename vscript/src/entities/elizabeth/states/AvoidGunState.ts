import { LizState, LizStateName } from "./LizState";
import Elizabeth from "../Elizabeth";
import Timer from "../../../utils/Timer";
import { getSpeechClip, LizSpeechTag } from "../lizSpeech";

export default class AvoidGunState extends LizState {
	private stateSwitchTimer: Timer;

	// Longest she'll keep walking out of the way before giving up
	private readonly maxSeconds = 6;

	public constructor(liz: Elizabeth) {
		super(LizStateName.AvoidGun, liz);
		this.stateSwitchTimer = new Timer(2);
	}

	public enter(): void {
		this.liz.setSequence("standing_idle");
		this.stateSwitchTimer.reset();

		this.liz.facePlayer();

		// Right away, not after whatever she was saying
		const clip = getSpeechClip(LizSpeechTag.GunPoint, null, null);
		if (clip !== null) {
			const speech = this.liz.getSpeech();
			speech.clearQueue();
			speech.playClip(clip);
		}

		this.liz.getMove().moveTo(this.liz.getFloorNearPlayer(100, 70));
	}

	public update(delta: number): void {
		this.stateSwitchTimer.tick(delta);
	}

	public isCompleted(): boolean {
		return this.stateSwitchTimer.isDone() && (!this.liz.getMove().isMoving() || this.stateSwitchTimer.getTime() > this.maxSeconds);
	}

	public getComfortDistance(): number {
		return Infinity;
	}

	public allowsReactions(): boolean {
		return false;
	}
}
