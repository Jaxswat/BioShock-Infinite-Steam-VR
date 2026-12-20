import {LizState, LizStateName} from "./LizState";
import Elizabeth from "../Elizabeth";
import Timer from "../../../utils/Timer";
import {getClipByName, getSpeechClip, LizSpeechClip, LizSpeechTag} from "../lizSpeech";
import { LookBehavior } from "../components/LookAtComponent";
import { pickWeighted } from "../lizPoints";

enum IdleBehavior {
    Fidget = 0,
    Sway = 1,
    Hum = 2,
}

/**
 * Standing around near the player. Every so often she fidgets, sways, or hums.
 */
export default class IdleState extends LizState {
    private stateSwitchTimer: Timer;
    private greetingTimer: Timer;
    private playedGreeting: boolean;

    private behaviorTimer: Timer;
    private behaviorPending: boolean;
    private behavior: IdleBehavior | null;
    private behaviorEndTime: number;
    private hummingSound: boolean;
    private hummingClip: LizSpeechClip | null;
    private behaviorStartTime: number;
    private lastBehaviorTimes: number[];

    private readonly minIdleSeconds = 6;
    private readonly maxIdleSeconds = 14;
    private readonly behaviorChance = 0.45;
    private readonly behaviorWeights = [1, 1, 0.7];
    private readonly behaviorCooldowns = [90, 120, 240];
    private readonly humQuietSeconds = 5;
    private readonly humSound = "liz_humming";
    private readonly humClip = "liz_clip_chirps_will_the_circle_humming_short";

    public constructor(liz: Elizabeth) {
        super(LizStateName.Idle, liz);
        this.stateSwitchTimer = new Timer(5);
        this.greetingTimer = new Timer(2);
        this.playedGreeting = false;

        this.behaviorTimer = new Timer(0);
        this.behaviorPending = false;
        this.behavior = null;
        this.behaviorEndTime = 0;
        this.hummingSound = false;
        this.hummingClip = null;
        this.behaviorStartTime = 0;
        this.lastBehaviorTimes = [-1000, -1000, -1000];
    }

    public enter(): void {
        // Re-entering from Idle skips exit, so a hum could still be going
        this.endBehavior();
        this.liz.setSequence("standing_idle");
        this.liz.facePlayer();
        this.behaviorPending = false;

        // Player just got her attention, so watch them instead of zoning out
        const attentiveSeconds = this.liz.getAttentiveSecondsLeft();
        if (attentiveSeconds > 0) {
            this.stateSwitchTimer.resetWithWaitSeconds(Math.max(attentiveSeconds, 2));
            this.liz.getLookAt().setTargetEntity(this.liz.getPlayer().GetHMDAvatar(), LookBehavior.TRACKING);
            return;
        }

        this.stateSwitchTimer.resetWithWaitSeconds(RandomFloat(this.minIdleSeconds, this.maxIdleSeconds));
        this.liz.getLookAt().setTargetPosition(this.getRestingGaze(), LookBehavior.NATURAL);

        if (RandomFloat(0, 1) < this.behaviorChance) {
            this.behaviorPending = true;
            this.behaviorTimer.resetWithWaitSeconds(RandomFloat(1.5, 4));
        }
    }

    public exit(): void {
        this.endBehavior();
    }

    public update(delta: number): void {
        this.stateSwitchTimer.tick(delta);

        if (!this.playedGreeting) {
            this.greetingTimer.tick(delta);

            if (this.greetingTimer.isDone() && !this.liz.getSpeech().isSpeaking()) {
                this.playedGreeting = true;
                const clip = getSpeechClip(LizSpeechTag.Greeting, null, null);
                if (clip !== null) {
                    this.liz.getSpeech().queueClip(clip);
                }
            }
        }

        if (this.behaviorPending) {
            this.behaviorTimer.tick(delta);
            if (this.behaviorTimer.isDone()) {
                this.behaviorPending = false;
                this.startBehavior();
            }
        }

        const swayFinished = this.behavior === IdleBehavior.Sway && Time() - this.behaviorStartTime > 0.5 && this.liz.getEntity().IsSequenceFinished();
        if (swayFinished || (this.behavior !== null && Time() > this.behaviorEndTime)) {
            this.endBehavior();
        }
    }

    private startBehavior() {
        const candidates: IdleBehavior[] = [];
        const weights: number[] = [];
        let totalWeight = 0;

        const speech = this.liz.getSpeech();
        const canHum = !speech.isSpeaking() && speech.getSecondsSinceSpoke() > this.humQuietSeconds;
        for (const behavior of [IdleBehavior.Fidget, IdleBehavior.Sway, IdleBehavior.Hum]) {
            if (Time() - this.lastBehaviorTimes[behavior] < this.behaviorCooldowns[behavior] || (behavior === IdleBehavior.Hum && !canHum)) {
                continue;
            }

            candidates.push(behavior);
            weights.push(this.behaviorWeights[behavior]);
            totalWeight += this.behaviorWeights[behavior];
        }

        const behavior = pickWeighted(candidates, weights, totalWeight);
        if (behavior === null) {
            return;
        }

        this.behavior = behavior;
        this.behaviorStartTime = Time();
        this.lastBehaviorTimes[behavior] = Time();
        const entity = this.liz.getEntity();

        if (behavior === IdleBehavior.Fidget) {
            // The model loops the hand rub, but it only looks right played once, so cut it just before it wraps
            const rubSeconds = entity.SequenceDuration("fidget_rubbing_hands_together");
            this.liz.setSequence("fidget_rubbing_hands_together", true);
            this.behaviorEndTime = Time() + (rubSeconds > 0 ? rubSeconds - 0.05 : 2.2);
        } else if (behavior === IdleBehavior.Sway) {
            const swaySeconds = entity.SequenceDuration("swaying_looking_back");
            this.liz.setSequence("swaying_looking_back", true);
            this.behaviorEndTime = Time() + (swaySeconds > 0 ? swaySeconds : 2.5);
        } else {
            this.hum();
        }

        this.keepIdleFor(this.behaviorEndTime - Time());
    }

    /**
     * A bit of a song to herself, with a soft smile
     */
    private hum() {
        const entity = this.liz.getEntity();
        const clip = RandomInt(0, 1) === 0 ? getClipByName(this.humClip) : null;

        let seconds: number;
        if (clip !== null) {
            this.liz.getSpeech().queueClip(clip);
            this.hummingClip = clip;
            seconds = entity.GetSoundDuration(clip.assetName, "");
        } else {
            EmitSoundOn(this.humSound, entity);
            this.hummingSound = true;
            seconds = entity.GetSoundDuration(this.humSound, "");
        }

        seconds = Math.max(seconds, 2);
        this.behaviorEndTime = Time() + seconds;
        this.liz.getEmotion().setMood(0.75, seconds);
    }

    private endBehavior() {
        if (this.behavior === null) {
            return;
        }

        if (this.behavior === IdleBehavior.Hum && Time() < this.behaviorEndTime) {
            if (this.hummingSound) {
                StopSoundOn(this.humSound, this.liz.getEntity());
            } else if (this.hummingClip !== null) {
                this.liz.getSpeech().stopClip(this.hummingClip);
            }
        }

        if (this.liz.getSequence() !== "standing_idle") {
            this.liz.setSequence("standing_idle");
        }

        this.behavior = null;
        this.hummingSound = false;
        this.hummingClip = null;
    }

    /**
     * Don't leave halfway through a behavior
     */
    private keepIdleFor(seconds: number) {
        const needed = this.stateSwitchTimer.getTime() + seconds + 0.5;
        if (needed > this.stateSwitchTimer.getWaitSeconds()) {
            this.stateSwitchTimer.setWaitSeconds(needed);
        }
    }

    /**
     * Somewhere off in the player's general direction, so she's with them without staring at them
     */
    private getRestingGaze(): Vector {
        const eyes = this.liz.getEyePosition();
        const toPlayer = subVector(this.liz.getPlayerFeet(), eyes);
        const yaw = Math.atan2(toPlayer.y, toPlayer.x) + Deg2Rad(RandomFloat(20, 40) * (RandomInt(0, 1) === 0 ? -1 : 1));
        return addVector(eyes, Vector(Math.cos(yaw) * 300, Math.sin(yaw) * 300, RandomFloat(-20, 10)));
    }

    public hasGreeted(): boolean {
        return this.playedGreeting;
    }

    public isCompleted(): boolean {
        return this.stateSwitchTimer.isDone();
    }

    public allowsGlances(): boolean {
        return true;
    }
}
