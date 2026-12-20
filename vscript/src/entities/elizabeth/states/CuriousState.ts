import {LizStateName, LizState} from "./LizState";
import Elizabeth from "../Elizabeth";
import {LizInterestPoint} from "../lizPoints";
import Timer from "../../../utils/Timer";
import { LookBehavior } from "../components/LookAtComponent";

/**
 * Walks over to an interest point, has a proper look, and maybe says something about it.
 */
export default class CuriousState extends LizState {
    private point: LizInterestPoint | null;
    private path: Vector[] | null;
    private moveTimer: Timer;
    private lookTimer: Timer;
    private hasReachedPoint: boolean;
    private hasReacted: boolean;
    private hasShared: boolean;
    private canceled: boolean;

    private readonly reactDelaySeconds = 1.2;
    private readonly shareSentiment = 0.7;

    public constructor(liz: Elizabeth) {
        super(LizStateName.Curious, liz);
        this.point = null;
        this.path = null;
        this.moveTimer = new Timer(15);
        this.lookTimer = new Timer(0);
        this.hasReachedPoint = false;
        this.hasReacted = false;
        this.hasShared = false;
        this.canceled = false;
    }

    /**
     * Pass the path if it's already been found, so it isn't searched for again
     */
    public setPoint(point: LizInterestPoint, path: Vector[] | null = null) {
        this.point = point;
        this.path = path;
    }

    public enter(): void {
        this.hasReachedPoint = false;
        this.hasReacted = false;
        this.hasShared = false;
        this.canceled = false;

        const path = this.path;
        this.path = null;
        if (this.point === null || !this.startWalking(this.point, path)) {
            this.canceled = true;
            return;
        }

        const points = this.liz.getPoints();
        points.markUsed(this.point);
        points.markLooked(this.point);
        this.moveTimer.reset();
    }

    private startWalking(point: LizInterestPoint, path: Vector[] | null): boolean {
        const move = this.liz.getMove();
        if (path !== null) {
            return move.followPath(path);
        }

        const spot = this.liz.getPoints().getVisitSpot(point, this.liz.getPosition());
        return spot !== null && move.moveTo(spot);
    }

    public exit(): void {
        this.point = null;
        this.liz.getEmotion().clearMood();
    }

    public update(delta: number): void {
        if (this.canceled) {
            return;
        }

        const point = this.point!;
        const points = this.liz.getPoints();
        if (!points.isValid(point) || points.isHeld(point)) {
            this.canceled = true;
            return;
        }

        if (!this.hasReachedPoint) {
            this.moveTimer.tick(delta);

            if (this.liz.getMove().isAtTarget() || this.moveTimer.isDone()) {
                this.arrive(point);
            }
            return;
        }

        this.lookTimer.tick(delta);

        if (!this.hasReacted && this.lookTimer.getTime() > this.reactDelaySeconds) {
            this.hasReacted = true;
            this.liz.getAttention().commentOn(point, true);
        }

        // Turn to the player like "you seeing this?"
        if (!this.hasShared && point.sentiment >= this.shareSentiment && this.lookTimer.getProgress() > 0.55) {
            this.hasShared = true;
            const hmd = this.liz.getPlayer().GetHMDAvatar();
            if (hmd !== null) {
                this.liz.getLookAt().glanceAt(hmd.GetAbsOrigin(), 1.5, hmd);
            }
        }
    }

    private arrive(point: LizInterestPoint) {
        this.hasReachedPoint = true;

        const move = this.liz.getMove();
        const lookAt = this.liz.getLookAt();
        const position = this.liz.getPoints().getPosition(point);
        const lookSeconds = (3 + 4 * point.interest) * RandomFloat(0.85, 1.15);

        move.stop();
        move.faceTowards(position);
        if (point.isProp) {
            lookAt.setTargetEntity(point.entity, LookBehavior.TRACKING);
        } else {
            lookAt.setTargetPosition(position, LookBehavior.TRACKING);
        }

        this.liz.getEmotion().setMood(point.sentiment, lookSeconds + 1);
        this.lookTimer.resetWithWaitSeconds(lookSeconds);
    }

    public isCompleted(): boolean {
        return this.canceled || (this.hasReachedPoint && this.lookTimer.isDone());
    }

    public getComfortDistance(): number {
        return 550;
    }
}
