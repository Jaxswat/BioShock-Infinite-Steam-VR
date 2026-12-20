import {LizState, LizStateName} from "./LizState";
import Elizabeth from "../Elizabeth";
import {LizChoreoPoint} from "../lizPoints";
import Timer from "../../../utils/Timer";
import {getSpeechClip, LizSpeechSentiment, LizSpeechTag} from "../lizSpeech";
import { LookBehavior } from "../components/LookAtComponent";

export default class ChoreoState extends LizState {
    private choreoPoint: LizChoreoPoint | null;
    private path: Vector[] | null;
    private choreoTimer: Timer;
    private moveTimer: Timer;
    private hasReachedPoint: boolean;
    private hasStartedChoreo: boolean;
    private canceled: boolean;

    private readonly featureSeconds = 60;
    // Ambient spots last as long as the player hangs around, up to a few minutes
    private readonly ambientMinSeconds = 120;
    private readonly ambientMaxSeconds = 300;
    private readonly maxSnapDistance = 48;

    public constructor(liz: Elizabeth) {
        super(LizStateName.Choreo, liz);
        this.choreoPoint = null;
        this.path = null;
        this.choreoTimer = new Timer(0);
        this.moveTimer = new Timer(15);
        this.hasReachedPoint = false;
        this.hasStartedChoreo = false;
        this.canceled = false;
    }

    /**
     * Pass the path if it's already been found, so it isn't searched for again
     */
    public setPoint(point: LizChoreoPoint, path: Vector[] | null = null) {
        this.choreoPoint = point;
        this.path = path;
    }

    public enter(): void {
        this.hasReachedPoint = false;
        this.hasStartedChoreo = false;
        this.canceled = false;

        const path = this.path;
        this.path = null;
        if (this.choreoPoint === null) {
            this.canceled = true;
            return;
        }

        this.liz.getPoints().markUsed(this.choreoPoint);
        this.moveTimer.reset();
        const move = this.liz.getMove();
        if (!(path !== null ? move.followPath(path) : move.moveTo(this.choreoPoint.position))) {
            this.canceled = true;
            return;
        }

        if (!this.choreoPoint.ambient && !this.liz.getSpeech().isSpeaking()) {
            const clip = getSpeechClip(LizSpeechTag.LookAtThis, LizSpeechSentiment.StrongLike, null);
            if (clip !== null) {
                this.liz.getSpeech().queueClip(clip);
            }
        }
    }

    public exit(): void {
        this.choreoPoint = null;
        this.liz.getEmotion().setSmile(0.0);
        this.liz.setSequence("standing_idle");
    }

    public update(delta: number): void {
        if (this.canceled) {
            return;
        }

        if (!this.hasReachedPoint) {
            this.moveTimer.tick(delta);

            if (this.moveTimer.isDone()) {
                this.canceled = true;
                this.liz.getMove().stop();
            } else if (this.liz.getMove().isAtTarget()) {
                this.hasReachedPoint = true;
                this.liz.getMove().stop();

                // Never snap through a wall or railing to a point she didn't actually get to
                if (VectorDistance(this.liz.getPosition(), this.choreoPoint!.position) > this.maxSnapDistance) {
                    this.canceled = true;
                    return;
                }
                this.startChoreo();
            }
            return;
        }

        this.choreoTimer.tick(delta);
    }

    private startChoreo() {
        const point = this.choreoPoint!;
        const entity = this.liz.getEntity();
        entity.SetAbsOrigin(point.position);
        entity.SetAbsAngles(point.angles.x, point.angles.y, point.angles.z);
        this.liz.setSequence(point.sequenceName, true);
        this.liz.getLookAt().setTargetEntity(this.liz.getPlayer().GetHMDAvatar(), LookBehavior.TRACKING);

        if (point.sequenceName === "dancing") {
            this.liz.getEmotion().setSmile(1.0);
        } else if (point.ambient) {
            // Relaxed half smile while leaning
            this.liz.getEmotion().setSmile(RandomFloat(0.25, 0.5));
        }

        let duration = point.duration;
        if (duration <= 0) {
            duration = point.ambient ? RandomFloat(this.ambientMinSeconds, this.ambientMaxSeconds) : this.featureSeconds;
        }

        this.choreoTimer.resetWithWaitSeconds(duration);
        this.hasStartedChoreo = true;
    }

    public isCompleted(): boolean {
        return this.canceled || (this.hasStartedChoreo && this.choreoTimer.isDone());
    }

    public getComfortDistance(): number {
        // Moving around nearby doesn't bother her, she only stops leaning to catch up
        if (this.choreoPoint !== null && this.choreoPoint.ambient) {
            return 500;
        }

        return 900;
    }

    public allowsGlances(): boolean {
        return this.hasStartedChoreo && this.choreoPoint !== null && this.choreoPoint.ambient;
    }
}
