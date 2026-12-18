// Every gameplay knob in one place. Units: metres, seconds, radians; the sim runs at TICK_HZ.

export const TICK_HZ = 60;
export const DT = 1 / TICK_HZ;

export const ROVER = {
  /** Collision radius against rocks, pylons and zapper arms (the model is ~1.2 x 1.7 m). */
  radius: 0.7,
  maxSpeed: 9,
  maxReverse: 4,
  accel: 14,
  /** Deceleration when the throttle opposes the motion. */
  brake: 26,
  /** Coasting deceleration with no throttle. */
  drag: 7,
  /** Turn rate at full steer and speed (rad/s); turning in place keeps `pivotShare` of it. */
  turnRate: 2.7,
  pivotShare: 0.45,
  /** Speed kept after hitting a rock or pylon. */
  bumpKeep: 0.45,
};

export const PICKUP_RADIUS = 1.3;

/** Off the edge: fall for this long, then respawn. */
export const FALL_TICKS = 60;
export const GRAVITY = 22;
/** Caught by a zapper arm: frozen and sparking for this long, then respawn. */
export const ZAP_TICKS = 60;
/** Half thickness of a zapper arm for hit tests. */
export const ARM_HALF = 0.2;
/** Solid radius of a zapper pylon. */
export const PYLON_RADIUS = 0.6;

/** Joystick and keyboard values are quantised to 1/INPUT_STEPS so runs replay exactly. */
export const INPUT_STEPS = 32;
