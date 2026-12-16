// Gu Yue school, metres. The upper gallery faces the clearing; the store
// below it turns the corner but leaves the rear bay open to cross-ventilation.
import * as THREE from 'three';
import { ACADEMY, dressTimber } from './academy';
import { PORCH_TRIM } from '../engine/academyStairs';

type Wood = THREE.MeshStandardMaterial;
type Palette = { darkWood: Wood; pillarWood: Wood; woodFloor: Wood; bambooWall: Wood; windowPaper: Wood };

/** Cylinder sides use U around the shaft. Rotate the cut to put long fibres
 * along the shaft like the squared posts, without changing the end grain. */
export function dressAcademyPost(geo: THREE.CylinderGeometry, material: Wood): void {
  const { height, radiusBottom, radiusTop } = geo.parameters;
  const uv = geo.getAttribute('uv'), normal = geo.getAttribute('normal');
  const circumference = Math.PI * (radiusBottom + radiusTop);
  const repeat = material.map?.repeat;
  for (let i = 0; i < uv.count; ++i) {
    if (Math.abs(normal.getY(i)) > 0.9) continue;
    const along = uv.getY(i) * height / 2.45;
    const around = (1 - uv.getX(i)) * circumference / 2.45;
    uv.setXY(i, along / (repeat?.x ?? 1), around / (repeat?.y ?? 1));
  }
}

export function academyGallery(mats: Palette): THREE.Group {
  const gallery = new THREE.Group();
  gallery.name = 'GuWorld.AcademyGallery';
  const deckW = ACADEMY.width + 1.5, deckD = ACADEMY.depth + 1.9;
  const deck = ACADEMY.lift + 0.13, eave = deck + ACADEMY.wallH - 0.24;
  const wall = ACADEMY.width / 2, rail = deckW * 0.48, stilt = deckW * 0.44;
  const winY = deck + ACADEMY.wallH * 0.56;
  const { darkWood, pillarWood, woodFloor, bambooWall, windowPaper } = mats;
  let cut = 42;
  for (const side of [-1, 1]) {
    // Work in elevation: local +Z is outward, local +X faces the entrance
    // on the left gallery and the rear on the right.
    const wing = new THREE.Group();
    wing.rotation.y = side * Math.PI / 2;
    gallery.add(wing);
    function put(geo: THREE.BufferGeometry, mat: Wood, x: number, y: number, z: number) {
      const part = new THREE.Mesh(geo, mat);
      part.position.set(x, y, z);
      part.castShadow = mat !== windowPaper;
      part.receiveShadow = true;
      wing.add(part);
      return part;
    }
    function beam(mat: Wood, w: number, h: number, d: number, x: number, y: number, z: number) {
      const geo = new THREE.BoxGeometry(w, h, d);
      if (mat !== bambooWall) dressTimber(geo, mat, cut++);
      return put(geo, mat, x, y, z);
    }

    // A single central window used to be bisected by the centre post.
    // Each teaching bay now takes a framed light between, not behind, posts.
    beam(pillarWood, ACADEMY.depth, 0.15, 0.16, 0, deck + 2.64, wall + 0.035);
    beam(darkWood, ACADEMY.depth, 0.39, 0.09, 0, deck + 0.25, wall + 0.023);
    beam(pillarWood, ACADEMY.depth, 0.095, 0.13, 0, deck + 0.48, wall + 0.06);
    for (const sign of [-1, 1]) {
      const bay = sign * ACADEMY.depth / 4;
      put(new THREE.PlaneGeometry(1.44, 1.19), windowPaper, bay, winY, wall + 0.06);
      for (const jamb of [-0.74, 0.74]) {
        beam(pillarWood, 0.10, 2.09, 0.16, bay + jamb, deck + 1.55, wall + 0.067);
      }
      beam(darkWood, 1.69, 0.105, 0.24, bay, winY - 0.61, wall + 0.105);
      beam(darkWood, 1.66, 0.095, 0.18, bay, winY + 0.615, wall + 0.089);
      beam(pillarWood, 0.055, 1.16, 0.07, bay, winY, wall + 0.10);
      // Knee braces below each end of the eave and the central shoulder.
      for (const post of [0, sign * deckD * 0.48]) {
        const inward = post === 0 ? sign : -sign;
        beam(pillarWood, 0.12, 0.94, 0.15, post + inward * 0.34,
          eave - 0.39, rail).rotation.z = -inward * Math.PI / 4;
      }
    }

    // The forward gallery has a tied slat blind. More is dropped towards
    // the afternoon sun. The battens meet the back of the roller.
    const blind = -side * deckD * 0.24, top = eave - 0.102;
    const rows = side < 0 ? 18 : 8;
    const bottom = top - rows * 0.043;
    const rollZ = rail + 0.106;
    beam(darkWood, 2.64, 0.072, 0.10, blind, top, rail + 0.082);
    for (let i = 0; i < rows; ++i) {
      beam(woodFloor, 2.53, 0.039, 0.015, blind, top - (i + 0.5) * 0.043, rollZ - 0.062);
    }
    function roll(mat: Wood, r: number, w: number, x: number) {
      const tube = new THREE.CylinderGeometry(r, r, w, 12);
      dressAcademyPost(tube, mat);
      put(tube, mat, x, bottom, rollZ).rotation.z = Math.PI / 2;
    }
    roll(woodFloor, 0.071, 2.55, blind);
    for (const offset of [-0.94, 0.94]) {
      roll(darkWood, 0.077, 0.043, blind + offset);
      beam(darkWood, 0.038, top - bottom, 0.014, blind + offset, (top + bottom) / 2, rollZ - 0.049);
    }

    // Support the deck on a forked central stilt rather than introducing
    // more legs into the side yard. Turn the woven screen at z = 2.76.
    beam(darkWood, deckD, 0.19, PORCH_TRIM.side.depth, 0, ACADEMY.lift - 0.026, deckW / 2 + PORCH_TRIM.side.offset);
    beam(darkWood, 2.38, 0.205, 0.22, 0, ACADEMY.lift - 0.226, stilt);
    for (const fork of [-1, 1]) {
      beam(pillarWood, 0.13, 1.30, 0.135, fork * 0.51, 0.827, stilt).rotation.z = -fork * Math.PI / 4;
    }
    beam(bambooWall, 2.76, 0.93, 0.065, -side * 1.38, 0.68, 5.41);
    for (const y of [0.22, 1.13]) {
      beam(darkWood, 2.87, 0.095, 0.11, -side * 1.42, y, 5.47);
    }
    for (const z of [1.34, 2.79]) {
      beam(pillarWood, 0.10, 1.37, 0.13, -side * z, 0.685, 5.49);
    }
  }
  return gallery;
}
