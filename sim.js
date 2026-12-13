// The drone in the browser: MuJoCo physics plus the same flight controller as
// tactile_drone/flight.py, so a stick input flies the same here as on the desktop.

const G = 9.81;

class PID {
  constructor(kp, ki = 0, kd = 0, integralLimit = 1, outputLimit = null) {
    Object.assign(this, { kp, ki, kd, integralLimit, outputLimit });
    this.reset();
  }
  reset() { this.integral = 0; this.prev = null; }
  update(error, dt, rate = null) {
    this.integral = Math.max(-this.integralLimit, Math.min(this.integralLimit, this.integral + error * dt));
    const derivative = rate !== null ? -rate : this.prev === null ? 0 : (error - this.prev) / dt;
    this.prev = error;
    let out = this.kp * error + this.ki * this.integral + this.kd * derivative;
    if (this.outputLimit !== null) out = Math.max(-this.outputLimit, Math.min(this.outputLimit, out));
    return out;
  }
}

export class Controller {
  constructor(c, mixer) {
    this.c = c;
    this.mixer = mixer;
    this.alt = new PID(9.0, 2.0, 4.2, 1.0, 6.0);
    this.roll = new PID(1.1, 0.3, 0.1, 0.2);
    this.pitch = new PID(1.1, 0.3, 0.1, 0.2);
    this.yawRate = new PID(0.06, 0.02, 0, 0.5);
    this.velFwd = new PID(2.0, 0.3, 0, 1.0);
    this.velLeft = new PID(2.0, 0.3, 0, 1.0);
  }
  // Same as FlightController.compute_raw with a VelocityCommand.
  compute(roll, pitch, yaw, p, q, r, rangeDown, vx, vy, vz, cmd, dt) {
    const clip = (v, l) => Math.max(-l, Math.min(l, v)), T = this.c.max_tilt;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const aFwd = this.velFwd.update(cmd.forward - (c * vx + s * vy), dt);
    const aLeft = this.velLeft.update(cmd.left - (-s * vx + c * vy), dt);
    const pitchDes = clip(aFwd / G, T), rollDes = clip(-aLeft / G, T);
    const tilt = Math.cos(roll) * Math.cos(pitch);
    const az = this.alt.update(cmd.altitude - rangeDown * tilt, dt, vz);
    const thrust = this.c.mass * (G + az) / Math.max(0.5, tilt);
    const u = [thrust, this.roll.update(rollDes - roll, dt, p), this.pitch.update(pitchDes - pitch, dt, q),
               this.yawRate.update(cmd.yaw_rate - r, dt)];
    return this.mixer.map(row => Math.max(0, Math.min(this.c.max_thrust, row[0] * u[0] + row[1] * u[1] + row[2] * u[2] + row[3] * u[3])));
  }
}

// Gaussian noise; pass a seeded uniform random function for repeatable runs.
export function gaussian(rand) {
  let u = 0;
  while (u === 0) u = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
}

export class Drone {
  // mujoco: the loaded module. flight: one entry of rooms.json. rand: uniform random in [0, 1).
  constructor(mujoco, flight, constants, mixer, rand = Math.random, noise = true) {
    this.mj = mujoco;
    this.f = flight;
    this.c = constants;
    this.rand = rand;
    this.noise = noise ? [0.005, 0.005, 0.005, 0.01, 0.01, 0.01, 0.01] : [0, 0, 0, 0, 0, 0, 0];
    this.model = mujoco.MjModel.from_xml_string(flight.xml);
    this.data = new mujoco.MjData(this.model);
    this.controller = new Controller(constants, mixer);
    this.reset();
  }
  reset() {
    this.mj.mj_resetData(this.model, this.data);
    this.data.qpos.set(this.f.qpos);
    this.data.act.set(this.f.act);
    this.mj.mj_forward(this.model, this.data);
    this.controller = new Controller(this.c, this.controller.mixer);
    this.time = 0;
    this.reached = false;
  }
  free() { this.data.delete(); this.model.delete(); }

  // Like Sensors.read_fast: what the flight controller gets, with noise.
  sense() {
    const sd = this.data.sensordata, a = this.f.sensors, n = this.noise.map(s => s && s * gaussian(this.rand));
    const [w, x, y, z] = sd.slice(a.quat, a.quat + 4), [bx, by, bz] = sd.slice(a.vel_body, a.vel_body + 3);
    let down = sd[a.range_down];
    if (down < 0 || down > this.c.range_max) down = this.c.range_max;
    return [
      Math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y)) + n[0],
      Math.asin(Math.max(-1, Math.min(1, 2 * (w * y - z * x)))) + n[1],
      Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z)) + n[2],
      sd[a.gyro] + n[3], sd[a.gyro + 1] + n[4], sd[a.gyro + 2] + n[5],
      Math.min(this.c.range_max, Math.max(0, down + n[6])),
      (1 - 2 * (y * y + z * z)) * bx + 2 * (x * y - w * z) * by + 2 * (x * z + w * y) * bz,
      2 * (x * y + w * z) * bx + (1 - 2 * (x * x + z * z)) * by + 2 * (y * z - w * x) * bz,
      2 * (x * z - w * y) * bx + 2 * (y * z + w * x) * by + (1 - 2 * (x * x + y * y)) * bz];
  }

  // One 40 ms control step with stick = [forward, left, turn] in -1..1 (velocity mode, like the env).
  // Returns the strongest bumper force felt during the step (N).
  step(stick) {
    const cmd = { forward: stick[0], left: stick[1], yaw_rate: stick[2] * 1.5, altitude: this.f.target_altitude };
    const t0 = this.f.sensors.touch_0, nb = this.c.n_bumpers, dt = this.c.timestep;
    let peak = 0;
    for (let k = 0; k < this.c.substeps; k++) {
      this.data.ctrl.set(this.controller.compute(...this.sense(), cmd, dt));
      this.mj.mj_step(this.model, this.data);
      for (let b = 0; b < nb; b++) peak = Math.max(peak, this.data.sensordata[t0 + b]);
    }
    this.time += this.c.substeps * dt;
    const q = this.data.qpos;
    this.reached ||= Math.hypot(q[0] - this.f.goal[0], q[1] - this.f.goal[1]) < this.c.goal_radius;
    return peak;
  }

  pose() {
    const q = this.data.qpos;
    return { x: q[0], y: q[1], z: q[2], quat: [q[3], q[4], q[5], q[6]], yaw: 2 * Math.atan2(q[6], q[3]) };
  }
  flipped() {
    const [w, x, y, z] = this.data.qpos.slice(3, 7);
    const roll = Math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y)), pitch = Math.asin(Math.max(-1, Math.min(1, 2 * (w * y - z * x))));
    return Math.max(Math.abs(roll), Math.abs(pitch)) > 1.2;
  }
}
