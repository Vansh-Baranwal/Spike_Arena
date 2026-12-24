import { defineConfig } from 'vite';

// relative base, so the built site works from any folder or static host
export default defineConfig({ base: './', build: { target: 'es2022' } });
