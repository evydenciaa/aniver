// Deterministic visual simulation, not timing or performance evidence.
export const initialBurst=()=>({photosPublished:0,videosCompleted:0});
export function stepBurst(state){return {photosPublished:Math.min(100,state.photosPublished+20),videosCompleted:Math.min(20,state.videosCompleted+2)};}
