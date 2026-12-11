import * as sharp from './sharp.js';
import * as direct from './direct.js';
import * as sheer from './sheer.js';

const ARCHETYPES = Object.freeze({
  sharp,
  direct,
  sheer,
});

export function getArchetype(name) {
  const impl = ARCHETYPES[name];
  if (!impl) {
    throw new Error(`Unknown archetype: ${name}`);
  }
  return impl;
}

export { sharp, direct, sheer };
