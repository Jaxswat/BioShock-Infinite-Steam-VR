import Timer from "../../../utils/Timer";
import Elizabeth from "../Elizabeth";
import LizComponent from "./LizComponent";
import { SmoothedValue } from "../../../utils/Math";
import { LizDebug } from "../lizDebug";

export enum LookBehavior {
    NATURAL = 0,  // Natural scanning with saccades and fixations
    TRACKING = 1, // Focused tracking of a target (natural, fewer saccades)
}

export default class LookAtComponent extends LizComponent {
    private targetModeEntity: boolean;
    private targetPosition: Vector;
    private targetEntity: CBaseEntity | null;
    private headYaw: SmoothedValue;
    private headPitch: SmoothedValue;
    private eyesYaw: SmoothedValue;
    private eyesPitch: SmoothedValue;
    private strainTime: number;

    private readonly HEAD_YAW_LIMIT = 60;
    private readonly HEAD_PITCH_LIMIT = 25;
    private readonly EYES_YAW_LIMIT = 35;
    private readonly EYES_PITCH_LIMIT = 25;
    // Eyes handle small gaze shifts alone, the head only joins in past these
    private readonly EYES_COMFORT_YAW = 15;
    private readonly EYES_COMFORT_PITCH = 10;
    private readonly HEAD_SMOOTH_TIME = 0.22;
    private readonly HEAD_MAX_SPEED = 200;
    private readonly EYES_SMOOTH_TIME = 0.035;
    private readonly EYES_MAX_SPEED = 900;
    // Holding the head turned this far for this long makes her turn her body instead
    private readonly STRAIN_YAW = 40;
    private readonly STRAIN_SECONDS = 0.6;
    // Pose parameter units per degree of real rotation. Tune if her eyes undershoot or overshoot
    // the player's eyes, see lookCalibration in lizDebug.ts.
    private readonly HEAD_YAW_GAIN = 1;
    private readonly HEAD_PITCH_GAIN = 1;
    private readonly EYES_YAW_GAIN = 1;
    private readonly EYES_PITCH_GAIN = 1;

    // Hop between their eyes and now and then the mouth, offsets from the headset centre
    private readonly FACE_EYE_OFFSET = 1.25;
    private readonly FACE_MOUTH_OFFSET = 3;
    private readonly FACE_MIN_FIXATION = 0.4;
    private readonly FACE_MAX_FIXATION = 1.6;
    
    private currentBehavior: LookBehavior;

    // Short looks at something else, after which she goes back to her target
    private glancing: boolean;
    private glancePosition: Vector;
    private glanceEntity: CBaseEntity | null;
    private glanceTimer: Timer;
    
    // Interest point system (offsets from the main target)
    private readonly INTEREST_POINT_RADIUS = 2.5;
    private interestPointTimer: Timer;
    private lookWithOffsetTimer: Timer;      // How long to look at a specific offset
    private currentLookAtOffset: Vector;     // Current offset from the main target
    private targetLookAtOffset: Vector;      // Target offset to move towards
    private readonly OFFSET_CHANGE_SPEED = 5.0; // How fast the eyes move between interest points
    
    private readonly SCAN_MIN_INTERVAL = 0.5;   // Min time to look at one interest point
    private readonly SCAN_MAX_INTERVAL = 2.0;   // Max time to look at one interest point
    private readonly SCAN_TRACKING_MULTIPLIER = 2.0; // Longer fixations when tracking
    
    private readonly MICROSACCADE_AMPLITUDE = 0.025; // Small random movements in inches
    private readonly MICROSACCADE_FREQ = 2.0;       // Frequency of microsaccades
    
    public constructor(liz: Elizabeth) {
        super(liz);
        this.enabled = true;
        this.targetModeEntity = false;
        this.targetPosition = Vector(0, 0, 0);
        this.targetEntity = null;
        this.headYaw = new SmoothedValue();
        this.headPitch = new SmoothedValue();
        this.eyesYaw = new SmoothedValue();
        this.eyesPitch = new SmoothedValue();
        this.strainTime = 0;

        this.currentBehavior = LookBehavior.NATURAL;
        this.glancing = false;
        this.glancePosition = Vector(0, 0, 0);
        this.glanceEntity = null;
        this.glanceTimer = new Timer(0);
        this.currentLookAtOffset = Vector(0, 0, 0);
        this.targetLookAtOffset = Vector(0, 0, 0);
        
        this.interestPointTimer = new Timer(this.getRandomScanInterval());
        this.lookWithOffsetTimer = new Timer(0.1);
    }
    
    private getRandomScanInterval(): number {
        if (this.isLookingAtPlayerFace()) {
            return RandomFloat(this.FACE_MIN_FIXATION, this.FACE_MAX_FIXATION);
        }

        let interval = this.SCAN_MIN_INTERVAL + Math.random() * (this.SCAN_MAX_INTERVAL - this.SCAN_MIN_INTERVAL);
        
        if (this.currentBehavior === LookBehavior.TRACKING) {
            interval *= this.SCAN_TRACKING_MULTIPLIER;
        }
        
        return interval;
    }
    
    private generateNewOffset(): Vector {
        const hmd = this.liz.getPlayer().GetHMDAvatar();
        if (hmd !== null && this.isLookingAtPlayerFace()) {
            const roll = Math.random();
            if (roll < 0.15) {
                return Vector(0, 0, -this.FACE_MOUTH_OFFSET);
            }

            const side = roll < 0.6 ? -1 : 1;
            return mulVector(hmd.GetRightVector(), (this.FACE_EYE_OFFSET * side) as Vector);
        }

        // If tracking, use smaller offsets for more focused attention
        const radiusMultiplier = this.currentBehavior === LookBehavior.TRACKING ? 0.4 : 1.0;
        
        const radius = this.INTEREST_POINT_RADIUS * radiusMultiplier;
        const xOffset = (Math.random() * 2 - 1) * radius;
        const yOffset = (Math.random() * 2 - 1) * radius;
        const zOffset = (Math.random() * 2 - 1) * radius * 0.3; // Less vertical movement
        
        return Vector(xOffset, yOffset, zOffset);
    }

    // Update the current look at offset with microsaccades and interest point changes
    private updateLookAtOffset(delta: number): void {
        this.interestPointTimer.tick(delta);
        
        if (this.interestPointTimer.isDone()) {
            this.targetLookAtOffset = this.generateNewOffset();
            
            const interval = this.getRandomScanInterval();
            this.interestPointTimer.resetWithWaitSeconds(interval);
            this.lookWithOffsetTimer.resetWithWaitSeconds(0.1);
            
            if (Math.random() < 0.3) {
                this.liz.getEmotion().getBlinkingAnimation().triggerBlink(false, 0.3);
            }
        }
        
        this.lookWithOffsetTimer.tick(delta);
        
        if (!this.lookWithOffsetTimer.isDone()) {
            // Fast movement toward new point
            const t = this.lookWithOffsetTimer.getProgress() * this.OFFSET_CHANGE_SPEED * delta;
            this.currentLookAtOffset.x = this.safeLerp(t, this.currentLookAtOffset.x, this.targetLookAtOffset.x);
            this.currentLookAtOffset.y = this.safeLerp(t, this.currentLookAtOffset.y, this.targetLookAtOffset.y);
            this.currentLookAtOffset.z = this.safeLerp(t, this.currentLookAtOffset.z, this.targetLookAtOffset.z);
        } else {
            // microsaccades during fixation
            const microX = Math.sin(Time() * this.MICROSACCADE_FREQ) * this.MICROSACCADE_AMPLITUDE;
            const microY = Math.cos(Time() * this.MICROSACCADE_FREQ * 1.3) * this.MICROSACCADE_AMPLITUDE;
            const microZ = Math.sin(Time() * this.MICROSACCADE_FREQ * 0.7) * this.MICROSACCADE_AMPLITUDE * 0.5;
            
            this.currentLookAtOffset = addVector(this.targetLookAtOffset, Vector(microX, microY, microZ));
        }
    }

    public updatePose(delta: number) {
        if (this.glancing) {
            this.glanceTimer.tick(delta);
            if (this.glanceTimer.isDone()) {
                this.endGlance();
            }
        }

        this.updateLookAtOffset(delta);
        
        let target = this.getNextPosition();
        const calibrating = LizDebug.isLookCalibration();
        if (calibrating) {
            const hmd = this.liz.getPlayer().GetHMDAvatar();
            if (hmd !== null) {
                target = hmd.GetAbsOrigin();
            }
        }

        const lizEntity = this.liz.getEntity();
        const lizFwd = lizEntity.GetForwardVector();
        const lizRight = lizEntity.GetRightVector();

        // From her eyes, not her feet. Up close it's a few degrees off
        const eyePosition = this.liz.getEyePosition();

        let directionToTarget = subVector(target, eyePosition);
        directionToTarget.z = 0;
        
        if (directionToTarget.Length() < 0.001) {
            return;
        }
        
        directionToTarget = directionToTarget.Normalized();
        
        let dot = lizFwd.Dot(directionToTarget);
        dot = Math.max(-1, Math.min(1, dot));
        const radAngle = Math.acos(dot);
        let angleToTarget = (radAngle * 180) / Math.PI;
        
        const rightDot = lizRight.Dot(directionToTarget);
        if (rightDot < 0) {
            angleToTarget *= -1;
        }

        const directionFromEyes = subVector(target, eyePosition);
        const vecToAngle = VectorToAngles(directionFromEyes);
        
        let pitchToTarget: number;
        if (vecToAngle.x > 180) {
            pitchToTarget = (360 - vecToAngle.x);
        } else {
            pitchToTarget = -vecToAngle.x;
        }
        
        // Head covers whatever the eyes can't comfortably reach, eyes make up the rest.
        // Eyes are quick and lead, the head catches up, and the eyes counter-rotate as it does.
        const headYaw = this.headYaw.update(calibrating ? 0 : this.getHeadShare(angleToTarget, this.EYES_COMFORT_YAW, this.HEAD_YAW_LIMIT), this.HEAD_SMOOTH_TIME, this.HEAD_MAX_SPEED, delta);
        const headPitch = this.headPitch.update(calibrating ? 0 : this.getHeadShare(pitchToTarget, this.EYES_COMFORT_PITCH, this.HEAD_PITCH_LIMIT), this.HEAD_SMOOTH_TIME, this.HEAD_MAX_SPEED, delta);
        const eyesYaw = this.eyesYaw.update(this.clampAngle(angleToTarget - headYaw, this.EYES_YAW_LIMIT), this.EYES_SMOOTH_TIME, this.EYES_MAX_SPEED, delta);
        const eyesPitch = this.eyesPitch.update(this.clampAngle(pitchToTarget - headPitch, this.EYES_PITCH_LIMIT), this.EYES_SMOOTH_TIME, this.EYES_MAX_SPEED, delta);

        lizEntity.SetPoseParameter("head_yaw", -headYaw * this.HEAD_YAW_GAIN); // Negate yeehaw yaws
        lizEntity.SetPoseParameter("head_pitch", headPitch * this.HEAD_PITCH_GAIN);
        lizEntity.SetPoseParameter("eyes_yaw", -eyesYaw * this.EYES_YAW_GAIN);
        lizEntity.SetPoseParameter("eyes_pitch", eyesPitch * this.EYES_PITCH_GAIN);

        this.updateStrain(Math.abs(angleToTarget) > this.STRAIN_YAW, target, delta);
    }

    public isLookingAtPlayerFace(): boolean {
        const player = this.liz.getPlayer();
        const hmd = player !== null ? player.GetHMDAvatar() : null;
        if (hmd === null) {
            return false;
        }

        const entity = this.glancing ? this.glanceEntity : (this.targetModeEntity ? this.targetEntity : null);
        return entity === hmd;
    }

    private getHeadShare(angle: number, eyesComfort: number, headLimit: number): number {
        const share = Math.max(0, Math.abs(angle) - eyesComfort);
        return Math.sign(angle) * Math.min(share, headLimit);
    }

    private clampAngle(angle: number, limit: number): number {
        return Math.max(-limit, Math.min(limit, angle));
    }

    /**
     * Nobody holds their head cranked to the side for long. If she can, she turns to face what she's looking at.
     */
    private updateStrain(straining: boolean, target: Vector, delta: number) {
        if (!straining || !this.liz.canTurnBody()) {
            this.strainTime = 0;
            return;
        }

        this.strainTime += delta;
        if (this.strainTime > this.STRAIN_SECONDS) {
            this.strainTime = 0;
            this.liz.getMove().faceTowards(target);
        }
    }

    private getNextPosition(): Vector {
        if (this.glancing) {
            if (this.glanceEntity !== null && IsValidEntity(this.glanceEntity)) {
                this.glancePosition = this.glanceEntity.GetAbsOrigin();
            }

            return addVector(this.glancePosition, this.currentLookAtOffset);
        }

        let pos = this.targetPosition;

        if (this.targetModeEntity && this.targetEntity !== null && IsValidEntity(this.targetEntity)) {
            pos = this.targetEntity.GetAbsOrigin();
            this.targetPosition = pos;
        }

        return addVector(pos, this.currentLookAtOffset);
    }
    
    public getTargetPosition(): Vector {
        return this.targetPosition;
    }
    
    public setTargetPosition(targetPosition: Vector, behavior?: LookBehavior) {
        this.targetModeEntity = false;
        this.targetPosition = Vector(targetPosition.x, targetPosition.y, targetPosition.z);
        
        if (behavior !== undefined) {
            this.setLookBehavior(behavior);
        }
        
        this.currentLookAtOffset = Vector(0, 0, 0);
        this.targetLookAtOffset = Vector(0, 0, 0);
        this.interestPointTimer.resetWithWaitSeconds(0.1);
    }

    public getTargetEntity(): CBaseEntity | null {
        return this.targetEntity;
    }
    
    public setTargetEntity(targetEntity: CBaseEntity | null, behavior?: LookBehavior) {
        this.targetModeEntity = true;
        this.targetEntity = targetEntity;
        
        if (behavior === undefined) {
            behavior = LookBehavior.TRACKING;
        }

        this.setLookBehavior(behavior);
        
        this.currentLookAtOffset = Vector(0, 0, 0);
        this.targetLookAtOffset = Vector(0, 0, 0);
        this.interestPointTimer.resetWithWaitSeconds(0.1);
    }
    
    /**
     * Looks at something for a few seconds, then goes back to the current target.
     * Pass an entity to follow it while it moves.
     */
    public glanceAt(position: Vector, seconds: number, entity: CBaseEntity | null = null) {
        this.glancing = true;
        this.glancePosition = Vector(position.x, position.y, position.z);
        this.glanceEntity = entity;
        this.glanceTimer.resetWithWaitSeconds(seconds);
        this.currentLookAtOffset = Vector(0, 0, 0);
        this.targetLookAtOffset = Vector(0, 0, 0);
        this.interestPointTimer.resetWithWaitSeconds(0.1);
    }

    public endGlance() {
        if (!this.glancing) {
            return;
        }

        this.glancing = false;
        this.glanceEntity = null;
        this.interestPointTimer.resetWithWaitSeconds(0.1);
    }

    public isGlancing(): boolean {
        return this.glancing;
    }

    /**
     * Angle in degrees between where her body faces and the position, ignoring height
     */
    public getAngleTo(position: Vector): number {
        const lizEntity = this.liz.getEntity();
        const direction = subVector(position, lizEntity.GetAbsOrigin());
        direction.z = 0;
        if (direction.Length() < 0.001) {
            return 0;
        }

        const dot = Math.max(-1, Math.min(1, lizEntity.GetForwardVector().Dot(direction.Normalized())));
        return Math.acos(dot) * 180 / Math.PI;
    }

    /**
     * How far to the side she can look without straining
     */
    public getComfortYaw(): number {
        return this.STRAIN_YAW + this.EYES_COMFORT_YAW;
    }

    public setLookBehavior(behavior: LookBehavior): void {
        if (this.currentBehavior !== behavior) {
            this.currentBehavior = behavior;
            this.interestPointTimer.resetWithWaitSeconds(0.1);
        }
    }
    
    public getLookBehavior(): LookBehavior {
        return this.currentBehavior;
    }

    private safeLerp(rate: number, current: number, target: number): number {
        if (isNaN(rate) || isNaN(current) || isNaN(target)) {
            return isNaN(current) ? 0 : current;
        }
        
        const result = Lerp(rate, current, target);
        
        if (isNaN(result)) {
            return current;
        }
        
        return result;
    }
}
