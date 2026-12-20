import {LizState, LizStateName} from "./LizState";
import Elizabeth from "../Elizabeth";
import Timer from "../../../utils/Timer";
import { LookBehavior } from "../components/LookAtComponent";

/**
 * Right after she first says hello, she waits with the double click picture up so the player learns
 * how to get her attention. Ends when they try it, wander off, or after a minute.
 */
export default class TutorialState extends LizState {
    private timeoutTimer: Timer;

    private readonly timeoutSeconds = 60;
    private readonly maxPlayerDistance = 360;

    public constructor(liz: Elizabeth) {
        super(LizStateName.Tutorial, liz);
        this.timeoutTimer = new Timer(this.timeoutSeconds);
    }

    public enter(): void {
        this.timeoutTimer.reset();
        this.liz.setSequence("standing_idle");
        this.liz.facePlayer();
        this.liz.getLookAt().setTargetEntity(this.liz.getPlayer().GetHMDAvatar(), LookBehavior.TRACKING);
        this.liz.getClickHint().show(this.timeoutSeconds);
    }

    public exit(): void {
        this.liz.getClickHint().hide();
    }

    public update(delta: number): void {
        this.timeoutTimer.tick(delta);
    }

    public isCompleted(): boolean {
        return this.timeoutTimer.isDone();
    }

    public getComfortDistance(): number {
        return this.maxPlayerDistance;
    }
}
