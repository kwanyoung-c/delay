import { defineConfig } from "vite";
import path from "path";

export default defineConfig({
  // 깃허브 저장소 이름인 /delay/ 경로를 고정으로 지정해 줍니다.
  base: "/delay/", 
  
  plugins: [],
  root: path.resolve(import.meta.dirname || __dirname),
  build: {
    outDir: path.resolve(import.meta.dirname || __dirname, "dist/public"),
    emptyOutDir: true,
  }
});
