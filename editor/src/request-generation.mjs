export function requestGeneration(){
  let generation=0,controller;
  return {
    next(){controller?.abort();controller=new AbortController();const owned=controller;const id=++generation;return {signal:owned.signal,current:()=>id===generation&&!owned.signal.aborted};},
    invalidate(){generation++;controller?.abort();}
  };
}
