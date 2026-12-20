import Elizabeth from "../entities/elizabeth/Elizabeth";
import TickDelta from "../utils/TickDelta";
import { CLICK_HINT_MODEL } from "../entities/elizabeth/components/ClickHintComponent";

export const __BundleAsGameScript = null;

const logicUpdateRate = 1 / 15; // 15 tps. Regular think logic can be slower.
const poseUpdateRate = 1 / 100; // 100 tps. Higher because pose updates need to be smooth.

// A script error inside a think function kills the think for good, freezing Liz.
// Errors get caught and printed instead, with repeats of the same error throttled.
const errorRepeatSeconds = 5;

let liz: Elizabeth;
let tickDelta: TickDelta;
let poseDelta: TickDelta;
// Last error per think, so two thinks failing at once don't defeat the throttle
const lastErrors: { [think: string]: { message: string, time: number } } = {};

export function Precache(this: void, context: any) {
    PrecacheModel(CLICK_HINT_MODEL, context);
}

export function Spawn(this: void, entityKeyValues: any) {
    liz = new Elizabeth(thisEntity);

    tickDelta = new TickDelta();
    poseDelta = new TickDelta();
    liz.getEntity().SetThink(ThinkLogic, "logic", logicUpdateRate);
    liz.getEntity().SetThink(ThinkPose, "pose", poseUpdateRate);
}

function ThinkLogic() {
    const delta = tickDelta.tick();
    try {
        liz.update(delta);
    } catch (err) {
        reportError("logic", err);
    }

    return logicUpdateRate;
}

function ThinkPose() {
    const delta = poseDelta.tick();
    try {
        liz.updatePose(delta);
    } catch (err) {
        reportError("pose", err);
    }

    return poseUpdateRate;
}

function reportError(think: string, err: any) {
    const message = tostring(err);
    const last = lastErrors[think];
    if (last !== undefined && last.message === message && Time() - last.time < errorRepeatSeconds) {
        return;
    }

    lastErrors[think] = { message: message, time: Time() };
    print("[Elizabeth] " + think + " error: " + message);
}
