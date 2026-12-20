import LizComponent from "./LizComponent";
import Elizabeth from "../Elizabeth";
import Timer from "../../../utils/Timer";
import { LizChoreoPoint, LizInterestPoint, pickWeighted } from "../lizPoints";
import { LizTagClass } from "../lizEnums";
import { getClipByName, getSpeechClip, LizSpeechTag } from "../lizSpeech";
import { LizStateName } from "../states/LizState";

/**
 * Background awareness. While she's idling, following, or hanging around, she glances at
 * interest points nearby, checks in on the player now and then, notices when they stare at her,
 * and every so often says something about what she sees.
 */
export default class AttentionComponent extends LizComponent {
    private readonly minGlanceIntervalSeconds = 4;
    private readonly maxGlanceIntervalSeconds = 10;
    private readonly minCheckInSeconds = 10;
    private readonly maxCheckInSeconds = 25;
    private readonly checkInDistance = 800;
    private readonly commentCooldownSeconds = 15;
    // Distance where a point is half as likely to be picked as one right next to her
    private readonly closenessFalloff = 250;
    private readonly heldWeightMultiplier = 5;
    private readonly playerGazeWeightMultiplier = 3;
    private readonly playerGazeCos = Math.cos(12 * Math.PI / 180);
    private readonly turnAroundInterest = 0.8;
    private readonly eyeContactCos = Math.cos(10 * Math.PI / 180);
    private readonly eyeContactSeconds = 2.5;
    private readonly eyeContactCooldownSeconds = 25;
    private readonly summonPlayerDistance = 250;
    private readonly smellMaxHeight = 96;
    // Smells don't need a clear view, the point is often inside the trash can model. A wall still blocks them.
    private readonly smellSightTolerance = 40;
    private readonly smellCommentCooldownSeconds = 5;
    // A random chance every tick that works out to about one sneeze this often
    private readonly averageSneezeSeconds = 2700;
    private readonly smellCoughChance = 0.35;
    private readonly coughClips = ["liz_clip_body_cough01", "liz_clip_body_cough02"];
    private readonly sneezeClip = "liz_clip_body_sneeze01";
    private readonly visitInsteadChance = 0.5;
    private readonly visitInsteadInterest = 0.6;
    private readonly showMaxDistance = 1500;
    private readonly showCos = Math.cos(8 * Math.PI / 180);
    private readonly lookingTowardCos = Math.cos(30 * Math.PI / 180);
    private readonly activationCos = Math.cos(20 * Math.PI / 180);
    private readonly activationDistance = 1200;
    private readonly greetQuietSeconds = 3;
    // While attentive she looks around near the player, and follows their gaze
    private readonly attentiveSearchDistance = 300;
    private readonly jointAttentionSeconds = 1.2;
    private readonly leanGazeSeconds = 1.5;
    private readonly leanGazeDistance = 800;
    private readonly leanGazeCos = Math.cos(10 * Math.PI / 180);

    private glanceTimer: Timer;
    private checkInTimer: Timer;
    private glancePoint: LizInterestPoint | null;
    private forcedCommentPoint: LizInterestPoint | null;
    private quietUntil: number;
    private eyeContactTime: number;
    private playerGazePoint: LizInterestPoint | null;
    private playerGazeTime: number;
    private playerGazeLean: LizChoreoPoint | null;
    private playerGazeLeanTime: number;
    private lastEyeContactTime: number;

    public constructor(liz: Elizabeth) {
        super(liz);
        this.glanceTimer = new Timer(this.getGlanceInterval());
        this.checkInTimer = new Timer(RandomFloat(this.minCheckInSeconds, this.maxCheckInSeconds));
        this.glancePoint = null;
        this.forcedCommentPoint = null;
        this.quietUntil = 0;
        this.eyeContactTime = 0;
        this.lastEyeContactTime = -1000;
        this.playerGazePoint = null;
        this.playerGazeTime = 0;
        this.playerGazeLean = null;
        this.playerGazeLeanTime = 0;
    }

    public update(delta: number): void {
        this.updateEyeContact(delta);

        if (Time() < this.quietUntil) {
            return;
        }

        // Smells get through no matter what she's doing, short of throwing or dodging a gun
        const smelly = this.liz.canReact() ? this.findSmelly() : null;
        if (smelly !== null) {
            this.glance(smelly);
            return;
        }

        if (!this.liz.canGlance()) {
            if (this.glancePoint !== null && !this.glancePoint.smelly) {
                this.stopGlance();
            }
            return;
        }

        const lookAt = this.liz.getLookAt();
        if (this.glancePoint !== null && !lookAt.isGlancing()) {
            this.glancePoint = null;
        }

        if (this.liz.isAttentive() && this.updateJointAttention(delta)) {
            return;
        }

        if (!this.liz.isAttentive() && this.eyeContactTime > this.eyeContactSeconds && Time() - this.lastEyeContactTime > this.eyeContactCooldownSeconds && !this.isBusyLooking()) {
            this.lastEyeContactTime = Time();
            this.lookAtPlayer(RandomFloat(2, 3.5));
            this.liz.getEmotion().setMood(0.85, 3.5);
            if (RandomFloat(0, 1) < 0.3) {
                this.say(LizSpeechTag.Acknowledge, null);
            }
            return;
        }

        if (RandomFloat(0, 1) < delta / this.averageSneezeSeconds && !this.liz.getSpeech().isSpeaking()) {
            this.sneeze();
            return;
        }

        if (lookAt.isGlancing()) {
            return;
        }

        this.checkInTimer.tick(delta);
        if (this.checkInTimer.isDone()) {
            this.checkInTimer.resetWithWaitSeconds(RandomFloat(this.minCheckInSeconds, this.maxCheckInSeconds));
            if (this.liz.getPlayerDistance() < this.checkInDistance) {
                this.lookAtPlayer(RandomFloat(1.2, 2.2));
                return;
            }
        }

        this.glanceTimer.tick(delta);
        if (!this.glanceTimer.isDone()) {
            return;
        }
        this.glanceTimer.resetWithWaitSeconds(this.getGlanceInterval());

        const point = this.pickGlance();
        if (point !== null) {
            this.glance(point);
        }
    }

    private getGlanceInterval(): number {
        return RandomFloat(this.minGlanceIntervalSeconds, this.maxGlanceIntervalSeconds);
    }

    private isBusyLooking(): boolean {
        return this.glancePoint !== null && this.glancePoint.interest >= 0.7 && this.liz.getLookAt().isGlancing();
    }

    /**
     * The player has to actually hold their gaze on her for a bit. Just having her in view doesn't count.
     */
    private updateEyeContact(delta: number) {
        const dot = this.liz.getPlayerViewDot(this.liz.getHeadPosition());
        const looking = dot !== null && dot > this.eyeContactCos
            && this.liz.getPlayerDistance() < this.checkInDistance
            && this.liz.isPlayerLooking();

        this.eyeContactTime = looking ? this.eyeContactTime + delta : 0;
    }

    private lookAtPlayer(seconds: number) {
        const hmd = this.liz.getPlayer().GetHMDAvatar();
        if (hmd === null) {
            return;
        }

        this.liz.getLookAt().glanceAt(hmd.GetAbsOrigin(), seconds, hmd);
        this.glancePoint = null;
    }

    /**
     * Smelly things get noticed the moment she walks past them
     */
    private findSmelly(): LizInterestPoint | null {
        const points = this.liz.getPoints();
        const lizPos = this.liz.getPosition();
        for (const point of points.getPoints()) {
            if (point.tagClass !== LizTagClass.Interest) {
                continue;
            }

            const interestPoint = point as LizInterestPoint;
            if (!interestPoint.smelly || !points.isLookAvailable(interestPoint)) {
                continue;
            }

            const position = points.getPosition(point);
            const flatDistance = Vector(position.x - lizPos.x, position.y - lizPos.y, 0).Length();
            if (flatDistance < interestPoint.noticeDistance && Math.abs(position.z - lizPos.z) < this.smellMaxHeight
                && points.canSee(point, this.liz.getEyePosition(), this.liz.getEntity(), this.smellSightTolerance)) {
                return interestPoint;
            }
        }

        return null;
    }

    private pickGlance(): LizInterestPoint | null {
        const points = this.liz.getPoints();
        const lookAt = this.liz.getLookAt();
        const eyes = this.liz.getEyePosition();
        const canTurn = this.liz.canTurnBody();
        const attentive = this.liz.isAttentive();
        const playerFeet = this.liz.getPlayerFeet();

        const candidates: LizInterestPoint[] = [];
        const weights: number[] = [];
        let totalWeight = 0;

        for (const point of points.getPoints()) {
            if (point.tagClass !== LizTagClass.Interest) {
                continue;
            }

            const interestPoint = point as LizInterestPoint;
            // Smelly things are noticed by walking past them, not by looking around
            if (interestPoint.smelly || interestPoint.interest <= 0 || !points.isLookAvailable(interestPoint)) {
                continue;
            }

            const position = points.getPosition(point);
            const distance = VectorDistance(position, eyes);
            if (distance >= interestPoint.noticeDistance) {
                continue;
            }

            if (attentive && VectorDistance(position, playerFeet) > this.attentiveSearchDistance) {
                continue;
            }

            // Off to the side: only worth turning around for if it's really interesting, and only while standing around
            if (lookAt.getAngleTo(position) > lookAt.getComfortYaw() && (!canTurn || interestPoint.interest < this.turnAroundInterest)) {
                continue;
            }

            let weight = interestPoint.interest / (1 + distance / this.closenessFalloff);
            if (interestPoint.lastLookTime < 0) {
                weight *= 2;
            }
            if (points.isHeld(point)) {
                weight *= this.heldWeightMultiplier;
            }

            // Whatever the player is looking at might catch her eye too
            const gazeDot = this.liz.getPlayerViewDot(position);
            if (gazeDot !== null && gazeDot > this.playerGazeCos) {
                weight *= attentive ? this.playerGazeWeightMultiplier * 2 : this.playerGazeWeightMultiplier;
            }

            candidates.push(interestPoint);
            weights.push(weight);
            totalWeight += weight;
        }

        return pickWeighted(candidates, weights, totalWeight, p => points.canSee(p, eyes, this.liz.getEntity()));
    }

    private glance(point: LizInterestPoint) {
        if (this.tryVisitInstead(point)) {
            return;
        }

        this.lookAtPoint(point, (1.5 + 3 * point.interest) * RandomFloat(0.85, 1.2));
        this.glancePoint = point;
    }

    private lookAtPoint(point: LizInterestPoint, seconds: number) {
        const points = this.liz.getPoints();
        this.liz.getLookAt().glanceAt(points.getPosition(point), seconds, point.isProp ? point.entity : null);
        this.liz.getEmotion().setMood(point.sentiment, seconds + 0.5);
        points.markLooked(point);
        this.commentOn(point, false);
    }

    /**
     * If something worth a closer look catches her eye while she's idling or wandering, she goes over
     * instead of just looking from here
     */
    private tryVisitInstead(point: LizInterestPoint): boolean {
        if (point.smelly || point.interest < this.visitInsteadInterest || RandomFloat(0, 1) > this.visitInsteadChance) {
            return false;
        }

        if (this.liz.isAttentive() || (!this.liz.isState(LizStateName.Idle) && !this.liz.isState(LizStateName.Wander))) {
            return false;
        }

        return this.liz.requestVisit(point);
    }

    /**
     * Stops looking around and commenting for a while, e.g. right after a coin catch
     */
    public quietFor(seconds: number) {
        this.quietUntil = Time() + seconds;
        this.glancePoint = null;
    }

    public isPlayerLookingAtMe(): boolean {
        if (this.liz.getPlayerDistance() > this.activationDistance) {
            return false;
        }

        // Anywhere on her counts, feet to head
        const feet = this.liz.getPosition();
        const head = this.liz.getHeadPosition();
        let bestDot = -1;
        for (let i = 0; i <= 4; i++) {
            const dot = this.liz.getPlayerViewDot(Vector(feet.x, feet.y, Lerp(i / 4, feet.z, head.z)));
            if (dot === null) {
                return false;
            }
            bestDot = Math.max(bestDot, dot);
        }

        return bestDot > this.activationCos && this.liz.isPlayerLooking();
    }

    /**
     * When the player keeps looking at something near her, she looks at it too
     */
    private updateJointAttention(delta: number): boolean {
        if (this.updateLeanGaze(delta)) {
            return true;
        }

        const point = this.findPointPlayerIsLookingAt();
        if (point === null || point !== this.playerGazePoint) {
            this.playerGazePoint = point;
            this.playerGazeTime = 0;
            return false;
        }

        this.playerGazeTime += delta;
        if (this.playerGazeTime < this.jointAttentionSeconds || point === this.glancePoint) {
            return false;
        }

        // Once per stare
        this.playerGazeTime = -1000;
        this.glance(point);
        return true;
    }

    /**
     * Looking at a lean spot for a moment while she's paying attention sends her over to lean there
     */
    private updateLeanGaze(delta: number): boolean {
        const lean = this.findLeanPlayerIsLookingAt();
        if (lean === null || lean !== this.playerGazeLean) {
            this.playerGazeLean = lean;
            this.playerGazeLeanTime = 0;
            return false;
        }

        this.playerGazeLeanTime += delta;
        if (this.playerGazeLeanTime < this.leanGazeSeconds) {
            return false;
        }

        this.playerGazeLeanTime = -1000;
        return this.liz.requestLean(lean);
    }

    /**
     * The lean spot closest to the middle of the player's view, if any
     */
    public findLeanPlayerIsLookingAt(): LizChoreoPoint | null {
        const playerFeet = this.liz.getPlayerFeet();
        let bestPoint: LizChoreoPoint | null = null;
        let bestDot = this.leanGazeCos;
        for (const point of this.liz.getPoints().getPoints()) {
            if (point.tagClass !== LizTagClass.Choreo || !(point as LizChoreoPoint).ambient || VectorDistance(point.position, playerFeet) > this.leanGazeDistance) {
                continue;
            }

            const dot = this.liz.getPlayerViewDot(point.position);
            if (dot !== null && dot > bestDot) {
                bestPoint = point as LizChoreoPoint;
                bestDot = dot;
            }
        }

        return bestPoint;
    }

    /**
     * The interest point closest to the middle of the player's view, if any
     */
    public findPointPlayerIsLookingAt(): LizInterestPoint | null {
        const hmd = this.liz.getPlayer().GetHMDAvatar();
        if (hmd === null) {
            return null;
        }

        const points = this.liz.getPoints();
        const playerEyes = hmd.GetAbsOrigin();

        let bestPoint: LizInterestPoint | null = null;
        let bestDot = this.showCos;
        for (const point of points.getPoints()) {
            if (point.tagClass !== LizTagClass.Interest || !points.isValid(point)) {
                continue;
            }

            const position = points.getPosition(point);
            if (VectorDistance(position, playerEyes) > this.showMaxDistance) {
                continue;
            }

            const dot = this.liz.getPlayerViewDot(position);
            if (dot !== null && dot > bestDot && points.canSee(point, playerEyes, this.liz.getPlayer())) {
                bestPoint = point as LizInterestPoint;
                bestDot = dot;
            }
        }

        return bestPoint;
    }

    /**
     * The player is pointing something out. She goes over if she can, otherwise looks from here.
     */
    public showPoint(point: LizInterestPoint) {
        this.quietUntil = 0;
        this.forcedCommentPoint = point;
        if (this.liz.requestVisit(point)) {
            return;
        }

        // Not tracked as a background glance, so states that don't allow glances won't cut it short
        this.lookAtPoint(point, 2.5 + 2 * point.interest);
    }

    /**
     * The player looked at her and double clicked
     */
    public greet() {
        this.quietUntil = 0;
        this.lookAtPlayer(3);
        this.liz.getEmotion().setMood(0.9, 4);

        // She always looks and smiles, but doesn't talk every single time
        const speech = this.liz.getSpeech();
        if (speech.isSpeaking() || speech.getSecondsSinceSpoke() < this.greetQuietSeconds) {
            return;
        }

        if (RandomFloat(0, 1) < 0.5 && this.say(LizSpeechTag.Acknowledge, null)) {
            return;
        }
        this.say(RandomInt(0, 1) === 0 ? LizSpeechTag.Greeting : LizSpeechTag.Chirp, 0.8);
    }

    /**
     * A sneeze every so often, with a blink and a glance down
     */
    private sneeze() {
        const clip = getClipByName(this.sneezeClip);
        if (clip === null) {
            return;
        }
        this.liz.getSpeech().queueClip(clip);

        const eyes = this.liz.getEyePosition();
        const forward = this.liz.getEntity().GetForwardVector();
        this.liz.getLookAt().glanceAt(addVector(eyes, Vector(forward.x * 40, forward.y * 40, -50)), 1.2);
        this.liz.getEmotion().getBlinkingAnimation().triggerBlink(true);
        this.glancePoint = null;
    }

    private say(tag: LizSpeechTag, sentiment: number | null): boolean {
        const clip = getSpeechClip(tag, sentiment, null);
        if (clip === null) {
            return false;
        }

        this.liz.getSpeech().queueClip(clip);
        return true;
    }

    public stopGlance() {
        this.liz.getLookAt().endGlance();
        this.liz.getEmotion().clearMood();
        this.glancePoint = null;
    }

    /**
     * Maybe says something about a point. Returns true if she did.
     * She only talks about things that are extreme or important, and not too often.
     */
    public commentOn(point: LizInterestPoint, visiting: boolean): boolean {
        if (point.comment < 0) {
            return false;
        }

        const speech = this.liz.getSpeech();
        const forced = point === this.forcedCommentPoint;
        const cooldown = point.smelly ? this.smellCommentCooldownSeconds : this.commentCooldownSeconds;
        if (speech.isSpeaking() || (!forced && speech.getSecondsSinceSpoke() < cooldown)) {
            return false;
        }

        if (!forced && point.comment === 0 && RandomFloat(0, 1) > this.getCommentChance(point, visiting)) {
            return false;
        }
        this.forcedCommentPoint = null;

        // Sometimes a bad smell just gets a cough
        if (point.smelly && RandomFloat(0, 1) < this.smellCoughChance) {
            const cough = getClipByName(this.coughClips[RandomInt(0, this.coughClips.length - 1)]);
            if (cough !== null) {
                speech.queueClip(cough);
                point.commented = true;
                return true;
            }
        }

        // No "look at that!" while leaning on a wall, it sounds like she's about to go over
        let speechTag = LizSpeechTag.Hmm;
        if (point.smelly) {
            speechTag = LizSpeechTag.Smelly;
        } else if (point.sentiment >= 0.6 && !this.liz.isState(LizStateName.Choreo)) {
            speechTag = LizSpeechTag.LookAtThis;
        }

        // "Booker, over here!" only makes sense if he's not already over here
        const position = this.liz.getPoints().getPosition(point);
        const allowSummon = visiting && this.liz.getPlayerDistance() > this.summonPlayerDistance && !this.isPlayerLookingToward(position);

        const clip = getSpeechClip(speechTag, point.sentiment, null, { allowSummon: allowSummon });
        if (clip === null) {
            return false;
        }

        speech.queueClip(clip);
        point.commented = true;
        return true;
    }

    private isPlayerLookingToward(position: Vector): boolean {
        const dot = this.liz.getPlayerViewDot(position);
        return dot !== null && dot > this.lookingTowardCos;
    }

    private getCommentChance(point: LizInterestPoint, visiting: boolean): number {
        if (point.smelly) {
            return visiting ? 1 : point.commented ? 0.4 : 0.9;
        }

        const extreme = point.smelly || point.sentiment <= 0.2 || point.sentiment >= 0.8;
        const important = point.interest >= 0.7;
        if (!extreme && !important) {
            if (!visiting) {
                return 0;
            }
            return point.commented ? 0.1 : 0.3;
        }

        const chance = point.commented ? 0.2 : 0.6;
        return visiting ? Math.min(chance * 1.5, 0.9) : chance;
    }
}
