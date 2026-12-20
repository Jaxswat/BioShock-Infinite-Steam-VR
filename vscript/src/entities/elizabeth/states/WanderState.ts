import {LizState, LizStateName} from "./LizState";
import Elizabeth from "../Elizabeth";
import Timer from "../../../utils/Timer";
import { LineTrace } from "../../../utils/Trace";
import { LookBehavior } from "../components/LookAtComponent";
import { getClosestNavPoint } from "../lizPoints";

/**
 * Strolls somewhere nearby to have a look around. Only picks spots in front of the player
 * that they can see, so she explores without wandering out of view.
 */
export default class WanderState extends LizState {
    private moveTimer: Timer;
    private lingerTimer: Timer;
    private hasArrived: boolean;
    private canceled: boolean;
    private presetSpot: Vector | null;
    private presetLingerSeconds: number;
    private lingerSeconds: number;

    private readonly minDistance = 150;
    // Under the comfort distance, so she doesn't end up somewhere the player is already too far from
    private readonly maxDistance = 400;
    private readonly minTravel = 100;
    private readonly viewSpreadDegrees = 70;
    private readonly attempts = 6;

    public constructor(liz: Elizabeth) {
        super(LizStateName.Wander, liz);
        this.moveTimer = new Timer(15);
        this.lingerTimer = new Timer(0);
        this.hasArrived = false;
        this.canceled = false;
        this.presetSpot = null;
        this.presetLingerSeconds = 0;
        this.lingerSeconds = 0;
    }

    /**
     * Go somewhere specific instead of picking a spot, e.g. stepping out of the player's way
     */
    public setSpot(spot: Vector, lingerSeconds: number) {
        this.presetSpot = spot;
        this.presetLingerSeconds = lingerSeconds;
    }

    public enter(): void {
        this.hasArrived = false;
        this.canceled = false;

        const spot = this.presetSpot !== null ? this.presetSpot : this.findSpot();
        this.lingerSeconds = this.presetLingerSeconds > 0 ? this.presetLingerSeconds : RandomFloat(4, 8);
        this.presetSpot = null;
        this.presetLingerSeconds = 0;
        if (spot === null || !this.liz.getMove().moveTo(spot)) {
            this.canceled = true;
            return;
        }

        this.moveTimer.reset();
    }

    public update(delta: number): void {
        if (this.canceled) {
            return;
        }

        if (!this.hasArrived) {
            this.moveTimer.tick(delta);
            if (this.liz.getMove().isAtTarget() || this.moveTimer.isDone()) {
                this.arrive();
            }
            return;
        }

        this.lingerTimer.tick(delta);
    }

    private arrive() {
        this.hasArrived = true;
        this.liz.getMove().stop();

        // Look out roughly the way she was walking
        const forward = this.liz.getEntity().GetForwardVector();
        const ahead = addVector(this.liz.getEyePosition(), mulVector(forward, 300 as Vector));
        this.liz.getLookAt().setTargetPosition(ahead, LookBehavior.NATURAL);
        this.lingerTimer.resetWithWaitSeconds(this.lingerSeconds);
        this.lingerSeconds = 0;
    }

    private findSpot(): Vector | null {
        const hmd = this.liz.getPlayer().GetHMDAvatar();
        if (hmd === null) {
            return null;
        }

        const playerEyes = hmd.GetAbsOrigin();
        const playerPos = this.liz.getPlayerFeet();
        const forward = hmd.GetForwardVector();
        const forwardYaw = Math.atan2(forward.y, forward.x);
        const lizPos = this.liz.getPosition();

        for (let i = 0; i < this.attempts; i++) {
            const yaw = forwardYaw + Deg2Rad(RandomFloat(-this.viewSpreadDegrees, this.viewSpreadDegrees));
            const distance = RandomFloat(this.minDistance, this.maxDistance);
            const target = addVector(playerPos, Vector(Math.cos(yaw) * distance, Math.sin(yaw) * distance, 0));

            const spot = getClosestNavPoint(target);
            if (spot === null || VectorDistance(spot, lizPos) < this.minTravel) {
                continue;
            }

            const sightTrace = new LineTrace(playerEyes, addVector(spot, Vector(0, 0, 40)));
            sightTrace.setIgnoreEntity(this.liz.getPlayer());
            if (sightTrace.run().getFraction() > 0.95) {
                return spot;
            }
        }

        return null;
    }

    public isCompleted(): boolean {
        return this.canceled || (this.hasArrived && this.lingerTimer.isDone());
    }

    public getComfortDistance(): number {
        return 500;
    }

    public allowsGlances(): boolean {
        return true;
    }
}
