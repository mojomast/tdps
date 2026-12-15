// AUTO-GENERATED texture table for the Terry rider model. Do not edit by hand.
// Regenerate with scripts/terry/pack_terry.py. URLs are resolved by Vite at build time
// (hashed asset files in dist/assets).

export const TERRY_TEXTURE_URLS = {
  atlas_head: new URL('./textures/atlas_head.webp', import.meta.url).href,
  atlas_torso: new URL('./textures/atlas_torso.webp', import.meta.url).href,
  illust_left_foot: new URL('./textures/illust_left_foot.png', import.meta.url).href,
  illust_left_forearm: new URL('./textures/illust_left_forearm.png', import.meta.url).href,
  illust_left_shin: new URL('./textures/illust_left_shin.png', import.meta.url).href,
  illust_left_thigh: new URL('./textures/illust_left_thigh.png', import.meta.url).href,
  illust_left_upper_arm: new URL('./textures/illust_left_upper_arm.png', import.meta.url).href,
  illust_right_foot: new URL('./textures/illust_right_foot.png', import.meta.url).href,
  illust_right_forearm: new URL('./textures/illust_right_forearm.png', import.meta.url).href,
  illust_right_hand: new URL('./textures/illust_right_hand.png', import.meta.url).href,
  illust_right_shin: new URL('./textures/illust_right_shin.png', import.meta.url).href,
  illust_right_thigh: new URL('./textures/illust_right_thigh.png', import.meta.url).href,
  illust_right_upper_arm: new URL('./textures/illust_right_upper_arm.png', import.meta.url).href,
  rev_left_foot: new URL('./textures/rev_left_foot.png', import.meta.url).href,
  rev_left_forearm: new URL('./textures/rev_left_forearm.png', import.meta.url).href,
  rev_left_hand: new URL('./textures/rev_left_hand.png', import.meta.url).href,
  rev_left_shin: new URL('./textures/rev_left_shin.png', import.meta.url).href,
  rev_left_thigh: new URL('./textures/rev_left_thigh.png', import.meta.url).href,
  rev_left_upper_arm: new URL('./textures/rev_left_upper_arm.png', import.meta.url).href,
  rev_right_foot: new URL('./textures/rev_right_foot.png', import.meta.url).href,
  rev_right_forearm: new URL('./textures/rev_right_forearm.png', import.meta.url).href,
  rev_right_hand: new URL('./textures/rev_right_hand.png', import.meta.url).href,
  rev_right_shin: new URL('./textures/rev_right_shin.png', import.meta.url).href,
  rev_right_thigh: new URL('./textures/rev_right_thigh.png', import.meta.url).href,
  rev_right_upper_arm: new URL('./textures/rev_right_upper_arm.png', import.meta.url).href,
} as const;

export type TerryTextureKey = keyof typeof TERRY_TEXTURE_URLS;

/** Average colour per texture, used as the node/offline fallback and while the image streams in. */
export const TERRY_TEXTURE_FALLBACKS: Record<TerryTextureKey, string> = {
  atlas_head: '#4c3d35',
  atlas_torso: '#371a1f',
  illust_left_foot: '#776e6a',
  illust_left_forearm: '#39161a',
  illust_left_shin: '#323844',
  illust_left_thigh: '#393c4a',
  illust_left_upper_arm: '#3d171c',
  illust_right_foot: '#736a66',
  illust_right_forearm: '#4a1c22',
  illust_right_hand: '#875946',
  illust_right_shin: '#323744',
  illust_right_thigh: '#3d404f',
  illust_right_upper_arm: '#3d171c',
  rev_left_foot: '#958883',
  rev_left_forearm: '#59262c',
  rev_left_hand: '#af715a',
  rev_left_shin: '#404759',
  rev_left_thigh: '#3e4659',
  rev_left_upper_arm: '#59252c',
  rev_right_foot: '#9b8e89',
  rev_right_forearm: '#57232a',
  rev_right_hand: '#af725a',
  rev_right_shin: '#454c5d',
  rev_right_thigh: '#444a5d',
  rev_right_upper_arm: '#58252c',
};

/** Flat-colour material keys that are not backed by a texture. */
export const TERRY_SOLID_COLORS: Record<string, string> = {
  cap_brim: '#ded6c7',
  shoe_top: '#ddd6c8',
};
