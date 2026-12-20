import LizComponent from "./LizComponent";
import Elizabeth from "../Elizabeth";
import {LizSpeechClip} from "../lizSpeech";
import Timer from "../../../utils/Timer";
import {EMPTY_ANIMATION, PoseParamAnimationComponent, speechClipToAnimation} from "./PoseParamAnimationComponent";

export default class SpeechComponent extends LizComponent {
    private mouthPoseAnimComponent: PoseParamAnimationComponent;

    private speechQueue: LizSpeechClip[];
    private currentClip: LizSpeechClip | null;
    private currentClipDuration: number;
    private clipTimer: Timer;
    private clipEndTime: number;

    /**
     * The amount of time to pad the end of a clip with silence
     */
    private readonly clipPaddingSeconds: number = 0.25;

    public constructor(liz: Elizabeth) {
        super(liz);

        this.mouthPoseAnimComponent = new PoseParamAnimationComponent(this.liz, "face_speak", null);

        this.speechQueue = [];
        this.currentClip = null;
        this.currentClipDuration = 0;
        this.clipTimer = new Timer(0);
        this.clipEndTime = -1000;
    }

    public update(delta: number) {
        this.clipTimer.tick(delta);

        if (!this.clipTimer.isDone() || this.speechQueue.length === 0) {
            return;
        }

        const clip = this.speechQueue.shift()!;
        this.playClip(clip);
    }

    public updatePose(delta: number) {
        this.mouthPoseAnimComponent.updatePose(delta);
    }

    /**
     * Plays a clip immediately
     */
    public playClip(clip: LizSpeechClip) {
        if (this.currentClip !== null && !this.clipTimer.isDone()) {
            StopSoundOn(this.currentClip.assetName, this.liz.getEntity());
            this.currentClip = null;
            this.currentClipDuration = 0;
        }

        this.currentClip = clip;
        // Played on her own entity so the sound moves with her. A speaker parented to her mouth stays put.
        EmitSoundOn(clip.assetName, this.liz.getEntity());
        const clipDuration = this.liz.getEntity().GetSoundDuration(clip.assetName, "");
        const waitSeconds = clipDuration + this.clipPaddingSeconds;
        this.currentClipDuration = clipDuration;
        this.clipTimer.setWaitSeconds(waitSeconds);
        this.clipTimer.reset();
        this.clipEndTime = Time() + waitSeconds;
        this.mouthPoseAnimComponent.setAnimation(speechClipToAnimation(clip));
    }

    /**
     * Queues a clip to be played next
     */
    public queueClip(clip: LizSpeechClip) {
        this.speechQueue.push(clip);
    }

    public clearQueue() {
        this.speechQueue = [];
    }

    /**
     * Cuts the clip off if it's playing, or drops it if it's still queued
     */
    public stopClip(clip: LizSpeechClip) {
        const index = this.speechQueue.indexOf(clip);
        if (index >= 0) {
            this.speechQueue.splice(index, 1);
        }

        if (this.currentClip === clip && !this.clipTimer.isDone()) {
            StopSoundOn(clip.assetName, this.liz.getEntity());
            this.clipTimer.setWaitSeconds(0);
            this.clipTimer.tick(0);
            this.clipEndTime = Time();
            this.mouthPoseAnimComponent.setAnimation(EMPTY_ANIMATION);
        }
    }

    public isSpeaking(): boolean {
        return !this.clipTimer.isDone() || this.speechQueue.length > 0;
    }

    /**
     * Seconds since she last finished saying something. 0 while talking.
     */
    public getSecondsSinceSpoke(): number {
        if (this.isSpeaking()) {
            return 0;
        }

        return Math.max(0, Time() - this.clipEndTime);
    }

    public getCurrentClip(): LizSpeechClip | null {
        return this.currentClip;
    }

    public getCurrentClipDuration(): number {
        return this.currentClipDuration;
    }

    public getCurrentClipProgress(): number {
        return Math.min(this.clipTimer.getTime() / this.currentClipDuration, 1);
    }
}
