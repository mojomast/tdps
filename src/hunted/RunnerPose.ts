import { MathUtils } from 'three';
import type { Agent, Reaction } from './Pursuit';
import type { makeRunner } from './Wardrobe';

type Runner = ReturnType<typeof makeRunner>;
const contacts = {
  high: { x: 0.05, y: 1.72, tint: 0xffed80 },
  center: { x: 0, y: 1.22, tint: 0x58ffe7 },
  side: { x: 0.32, y: 1.36, tint: 0xff92de },
  low: { x: 0.13, y: 0.43, tint: 0xffaa46 },
};

/** The spark follows the runner; the particle burst stays at the point of contact. */
export function contactPoint({ root }: Runner, a: Agent, hit: Reaction) {
  const contact = contacts[hit.zone];
  const offset = contact.x * hit.side * root.scale.x;
  return {
    feet: { x: a.x + offset * Math.cos(a.yaw), y: a.y, z: a.z - offset * Math.sin(a.yaw) },
    height: contact.y * root.scale.y,
  };
}

/** Sample the skate clock, including the ease back into the running cycle. */
export function poseRunner(runner: Runner, a: Agent, time: number, started: boolean, distance: number) {
  const { root, hips, torso, head, limbs, marker, flash } = runner;
  root.position.set(a.x, a.y, a.z);
  root.rotation.y = a.yaw;
  const hit = a.reaction;
  const age = hit ? time - hit.start : 0;
  const side = hit?.side ?? 1;
  const stun = MathUtils.smoothstep(a.stunned, 0, 0.55);
  const snap = hit ? MathUtils.smoothstep(age, 0, 0.085) * (1 - MathUtils.smoothstep(age, 0.14, 0.54)) : 0;
  const brace = stun * (hit ? MathUtils.smoothstep(age, 0.14, 0.52) : 1);
  const sway = Math.sin(time * 6 + a.index) * brace;
  const stride = !started || distance < 1.08 ? 0 : Math.sin(a.stride) * (1 - stun);
  const high = hit?.zone === 'high' ? snap : 0;
  const twist = hit?.zone === 'side' ? snap : 0;
  const low = hit?.zone === 'low' ? snap : 0;
  const center = hit?.zone === 'center' ? snap : 0;

  hips.position.y = 0.9 - 0.045 * Math.abs(stride) - 0.19 * brace + 0.1 * low;
  torso.rotation.set((started ? 0.13 : 0) - 0.55 * snap + 0.65 * low + 0.38 * brace,
    side * (0.95 * twist + 0.16 * snap) + 0.1 * sway, side * (0.31 * twist - 0.32 * low) + 0.08 * sway);
  head.rotation.set(-0.67 * high + 0.35 * center + 0.22 * brace, -side * (0.48 * high + 0.5 * twist), 0.13 * sway);
  for (const { leg, shin, arm, sign } of limbs) {
    const swing = stride * sign;
    const lift = side === sign ? low : 0;
    const sweep = side === sign ? twist : 0;
    leg.rotation.x = 0.65 * swing - 0.05 - 0.65 * brace - 1.12 * lift - 0.3 * snap;
    shin.rotation.x = Math.max(0, swing) * 0.78 + 1.4 * brace + 1.15 * lift + 0.4 * snap;
    arm.rotation.x = a.reach ? -1.05 : -swing * 0.95 - 0.66 * snap + 1.45 * sweep + 0.18 * brace;
    arm.rotation.z = sign * (0.3 * snap + 0.76 * sweep + 0.52 * low + 0.38 * high + 0.16 * brace);
  }
  marker.material.color.set(a.stunned ? 0x33feda : a.reach ? 0xffffff : 0xff3f1e);
  marker.scale.setScalar(a.reach ? 1.6 : 1);
  marker.position.y = hips.position.y + 1.38 - 0.13 * brace;
  flash.visible = !!hit && age < 0.22;
  if (hit && flash.visible) {
    const contact = contacts[hit.zone], t = age / 0.22;
    flash.position.set(contact.x * side, contact.y, 0.44);
    flash.material.color.set(contact.tint);
    flash.material.opacity = 1 - t * t;
    flash.rotation.z = side * t * 0.6;
    flash.scale.setScalar(0.16 + 0.32 * Math.sin(Math.PI * Math.sqrt(t)));
  }
}
