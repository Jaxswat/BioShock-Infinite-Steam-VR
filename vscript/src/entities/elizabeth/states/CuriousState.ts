import {LizStateName, LizState} from "./LizState";
import Elizabeth from "../Elizabeth";
import {LizCuriosityPoint, LizCuriosityUtils} from "../lizCuriosity";
import {getSpeechClip, LizSpeechTag} from "../lizSpeech";
import Timer from "../../../utils/Timer";
import { LookBehavior } from "../components/LookAtComponent";

export default class CuriousState extends LizState {
    private curiosityPoint: LizCuriosityPoint | null;
    private moveTimer: Timer;
    private curiosityTimer: Timer;
    private hasReachedPoint: boolean;
    private hasReacted: boolean;
    private canceled: boolean;

    private readonly reactDelaySeconds = 1.5;
    private readonly curiositySeconds = 6;

    public constructor(liz: Elizabeth) {
        super(LizStateName.Curious, liz);
        this.curiosityPoint = null;
        this.moveTimer = new Timer(15);
        this.curiosityTimer = new Timer(this.curiositySeconds);
        this.hasReachedPoint = false;
        this.hasReacted = false;
        this.canceled = false;
    }

    public enter(): void {
        this.hasReachedPoint = false;
        this.hasReacted = false;
        this.canceled = false;
        this.curiosityTimer.reset();

        this.curiosityPoint = LizCuriosityUtils.getNearestCuriosityPoint(this.liz.getPosition(), this.liz.getCuriosityPoints(), this.liz.getUsedCuriosityPoints());
        if (this.curiosityPoint === null) {
            this.canceled = true;
            return;
        }

        this.liz.getUsedCuriosityPoints().add(this.curiosityPoint.id);
        this.moveTimer.reset();
        this.liz.getMove().moveTo(this.curiosityPoint.position);
    }

    public exit(): void {
        this.liz.getEmotion().setSmile(0.0);
    }

    public update(delta: number): void {
        if (this.canceled) {
            return;
        }

        if (!this.hasReachedPoint) {
            this.moveTimer.tick(delta);

            if (this.liz.getMove().isAtTarget() || this.moveTimer.isDone()) {
                this.hasReachedPoint = true;
                this.liz.getMove().stop();
                this.liz.getLookAt().setTargetPosition(this.curiosityPoint!.position, LookBehavior.TRACKING);
            }
            return;
        }

        this.curiosityTimer.tick(delta);
        if (!this.hasReacted && this.curiosityTimer.getTime() > this.reactDelaySeconds) {
            this.hasReacted = true;
            this.react();
        }
    }

    private react() {
        const point = this.curiosityPoint!;
        let speechTag = LizSpeechTag.Hmm;
        if (point.smelly) {
            speechTag = LizSpeechTag.Smelly;
        } else if (point.sentiment > 0.5) {
            speechTag = LizSpeechTag.LookAtThis;
            this.liz.getEmotion().setSmile(point.sentiment);
        }

        const clip = getSpeechClip(speechTag, point.sentiment, null);
        if (clip !== null) {
            this.liz.getSpeech().queueClip(clip);
        }
    }

    public isCompleted(): boolean {
        return this.canceled || this.curiosityTimer.isDone();
    }
}
