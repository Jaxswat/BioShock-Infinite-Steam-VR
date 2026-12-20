import LizComponent from "./LizComponent";
import Elizabeth from "../Elizabeth";

/**
 * Tracks how long the player has been hanging around the same spot.
 */
export default class PlayerIdleComponent extends LizComponent {
    private readonly moveThreshold: number = 64;

    private anchor: Vector | null;
    private idleSeconds: number;

    public constructor(liz: Elizabeth) {
        super(liz);
        this.anchor = null;
        this.idleSeconds = 0;
    }

    public update(delta: number): void {
        // Headset position, so walking around the play space counts as moving, not just teleporting
        const playerPos = this.liz.getPlayerFeet();
        if (this.anchor === null || VectorDistance(playerPos, this.anchor) > this.moveThreshold) {
            this.anchor = playerPos;
            this.idleSeconds = 0;
            return;
        }

        this.idleSeconds += delta;
    }

    public getIdleSeconds(): number {
        return this.idleSeconds;
    }
}
