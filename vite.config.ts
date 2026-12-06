import { defineConfig } from 'vite';

export default defineConfig({
  // Addons import 'three'; point them at the WebGPU build so there is one copy of the core.
  resolve: { alias: [{ find: /^three$/, replacement: 'three/webgpu' }] },
  server: { port: 5190 },
  build: {
    rolldownOptions: {
      input: { index: 'index.html', lab: 'lab.html', factory: 'factory.html', sandbox: 'sandbox.html', friend: 'friend.html' },
    },
  },
});
