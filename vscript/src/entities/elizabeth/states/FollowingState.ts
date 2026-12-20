import {LizStateName, LizState} from "./LizState";
import Elizabeth from "../Elizabeth";
import Timer from "../../../utils/Timer";
import { LookBehavior } from "../components/LookAtComponent";

export default class FollowingState extends LizState {
    private lastPlayerPosition: Vector;
    private standingTimer: Timer;
    private readonly minDistanceToMove = 24;
    // Stop this far short of the player instead of walking into them. Closer when the player called her over.
    private readonly standOffDistance = 90;
    private readonly arriveDistance = 140;
    private readonly attentiveStandOffDistance = 50;
    private readonly attentiveArriveDistance = 70;
    private readonly attentiveGiveUpDistance = 120;
    // When she can't get any closer, she tries again this often, and gives up if the player is still close enough
    private readonly retrySeconds = 2;
    private readonly giveUpDistance = 350;

    public constructor(liz: Elizabeth) {
        super(LizStateName.Following, liz);
        this.lastPlayerPosition = this.liz.getPosition();
        this.standingTimer = new Timer(this.retrySeconds);
    }

    public enter(): void {
        this.goToPlayer();
    }

    public update(delta: number): void {
        const playerPos = this.liz.getPlayerFeet();
        if (VectorDistance(playerPos, this.lastPlayerPosition) >= this.minDistanceToMove) {
            this.goToPlayer();
            return;
        }

        if (this.liz.getMove().isMoving()) {
            return;
        }

        if (this.standingTimer.getTime() === 0) {
            const hmd = this.liz.getPlayer().GetHMDAvatar();
            if (hmd !== null) {
                this.liz.getLookAt().setTargetEntity(hmd, LookBehavior.TRACKING);
            }
        }

        this.standingTimer.tick(delta);
        if (this.standingTimer.isDone() && !this.isCompleted()) {
            this.goToPlayer();
        }
    }

    private goToPlayer(): void {
        const playerPos = this.liz.getPlayerFeet();
        const standOff = this.liz.isAttentive() ? this.attentiveStandOffDistance : this.standOffDistance;
        const toLiz = subVector(this.liz.getPosition(), playerPos);
        toLiz.z = 0;
        const target = toLiz.Length() > standOff
            ? addVector(playerPos, mulVector(toLiz.Normalized(), standOff as Vector))
            : playerPos;

        this.liz.getMove().moveTo(target);
        this.lastPlayerPosition = playerPos;
        this.standingTimer.reset();
    }

    public isCompleted(): boolean {
        const attentive = this.liz.isAttentive();
        const distance = this.liz.getPlayerDistance();
        return distance < (attentive ? this.attentiveArriveDistance : this.arriveDistance)
            || (this.standingTimer.isDone() && distance < (attentive ? this.attentiveGiveUpDistance : this.giveUpDistance));
    }

    public getComfortDistance(): number {
        return Infinity;
    }

    public allowsGlances(): boolean {
        return true;
    }
}
