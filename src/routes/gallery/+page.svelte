<script lang="ts">
  import { onMount } from 'svelte';
  type Entry = { id:string;url:string;prompt:string;mode:string;model:string;aspect:string;resolution:string;quality:string;width:number;height:number;seed:number;at:number };
  let images = $state<Entry[]>([]);
  let loading = $state(true);
  let error = $state('');
  let selected = $state<Entry | null>(null);
  onMount(async () => {
    try {
      const response = await fetch('/api/gallery');
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Unable to load gallery');
      images = body.images || [];
    } catch (cause) { error = cause instanceof Error ? cause.message : 'Gallery unavailable'; }
    finally { loading = false; }
  });
</script>
<svelte:head><title>Your gallery — Gen</title><meta name="description" content="Your private generation history." /></svelte:head>
<div class="shell">
  <header><a class="brand" href="/">g<span>.</span></a><nav aria-label="Studio navigation"><a href="/">CREATE</a><a href="/gallery" aria-current="page">MY GALLERY</a></nav><form method="POST" action="/logout"><button type="submit">SIGN OUT ↗</button></form></header>
  <main><div class="kicker">YOUR PRIVATE COLLECTION / GEN</div><div class="titlebar"><h1>Every idea,<br/><em>kept.</em></h1><span>{images.length} RECENT CREATIONS</span></div>
    {#if loading}<p role="status">Loading your images…</p>
    {:else if error}<p role="alert" class="error">{error}</p>
    {:else if !images.length}<div class="empty"><h2>Nothing here. Yet.</h2><p>Every image you generate will be saved here, along with its original prompt and settings.</p><a href="/">CREATE YOUR FIRST IMAGE ↗</a></div>
    {:else}
      <div class="gallery">{#each images as item}<button class="tile" onclick={() => selected = item} aria-label={'View ' + item.prompt}><img src={item.url} alt={item.prompt} loading="lazy"/><span><strong>{item.mode}</strong><small>{new Date(item.at).toLocaleDateString()}</small></span></button>{/each}</div>
    {/if}
  </main>
  {#if selected}<div class="overlay" role="presentation" onclick={(event) => {if(event.target===event.currentTarget)selected=null;}}><section role="dialog" aria-modal="true" aria-label="Image details"><button class="close" onclick={() => selected=null} aria-label="Close image details">✕</button><img src={selected.url} alt={selected.prompt}/><div class="details"><div class="eyebrow">{selected.mode} · {selected.model}</div><p>{selected.prompt}</p><div class="meta">{selected.width} × {selected.height} PX · {selected.quality.toUpperCase()} · SEED {selected.seed}</div><a class="reinterpret" href={'/?source=' + encodeURIComponent(selected.id)}>REINTERPRET IMAGE ↗</a><a class="download" href={selected.url} download={'gen-' + selected.seed + '.jpg'} target="_blank" rel="noreferrer">OPEN IMAGE ↗</a></div></section></div>{/if}
</div>
<style>
:global(*){box-sizing:border-box}:global(body){margin:0;background:#f4f2ed;color:#242a20;font-family:Inter,Arial,sans-serif;-webkit-font-smoothing:antialiased}:global(button),:global(a){-webkit-tap-highlight-color:transparent}:global(button:focus-visible),:global(a:focus-visible){outline:3px solid #8ba164;outline-offset:3px}
.shell{min-height:100dvh}header{height:75px;padding:0 clamp(18px,5vw,68px);border-bottom:1px solid #dce0d5;display:flex;align-items:center;gap:35px}.brand{font-size:40px;letter-spacing:-.14em;color:#283322;font-weight:850;text-decoration:none}.brand span{color:#88a364}nav{display:flex;gap:28px;align-items:center;flex:1}nav a,header button{font:inherit;font-size:10px;letter-spacing:.12em;font-weight:800;color:#777f70;text-decoration:none}nav a[aria-current]{color:#2b3d25;border-bottom:2px solid #819a67;padding:29px 0}header button{border:0;background:none;cursor:pointer}main{max-width:1560px;margin:auto;padding:clamp(28px,5vw,65px)}.kicker{font-size:11px;font-weight:800;letter-spacing:.16em;color:#7d906c}.titlebar{display:flex;justify-content:space-between;align-items:end;gap:20px;margin:20px 0 38px}.titlebar>span{font-size:10px;letter-spacing:.12em;color:#959e8c}h1{font-size:clamp(45px,7vw,88px);letter-spacing:-.075em;line-height:.99;font-weight:600;margin:0}h1 em{font-style:normal;color:#859e65}.gallery{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:18px}.tile{text-align:left;background:#fff;border:1px solid #e0e3da;padding:8px;cursor:pointer;min-width:0}.tile img{display:block;width:100%;aspect-ratio:1;object-fit:cover}.tile>span{display:flex;justify-content:space-between;gap:10px;padding:13px 5px 5px;text-transform:capitalize}.tile strong{font-size:12px}.tile small{font-size:10px;color:#959c8d}.tile:hover{border-color:#819a67}.empty{padding:80px 25px;text-align:center;background:#e9ebe3}.empty h2{font-size:30px;letter-spacing:-.04em}.empty p{font-size:13px;color:#778370;line-height:1.6}.empty a{display:inline-block;margin-top:16px;background:#293b26;color:white;padding:16px 20px;text-decoration:none;font-weight:800;font-size:11px}.error{color:#a42c20}.overlay{position:fixed;inset:0;z-index:50;background:#131a13e9;display:grid;place-items:center;padding:16px}.overlay section{position:relative;display:grid;grid-template-columns:minmax(0,1.6fr) minmax(240px,1fr);background:#f9faf5;width:min(100%,1050px);max-height:calc(100dvh - 32px);overflow:auto}.overlay img{width:100%;height:100%;max-height:80dvh;object-fit:contain;background:#151b14}.close{position:absolute;top:12px;right:12px;background:white;border:0;width:40px;height:40px;cursor:pointer}.details{padding:35px 24px;display:flex;flex-direction:column;justify-content:center}.eyebrow{font-size:10px;letter-spacing:.13em;text-transform:uppercase;font-weight:800;color:#819769}.details p{font-size:15px;line-height:1.65;overflow-wrap:anywhere}.meta{font-size:10px;color:#818b78}.download{font-size:11px;font-weight:800;margin-top:32px;color:#3b5632}
@media(max-width:640px){header{padding:0 15px;gap:17px;height:62px}.brand{font-size:31px}nav{gap:13px}nav a,header button{font-size:9px}nav a[aria-current]{padding:22px 0}main{padding:30px 15px}.titlebar{align-items:start;flex-direction:column;gap:16px;margin-bottom:25px}.gallery{grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}.tile{padding:5px}.tile>span{padding:11px 3px 4px}.overlay section{grid-template-columns:1fr}.overlay img{height:auto;max-height:53dvh}.details{padding:22px}.empty{padding:50px 20px}}

.reinterpret{display:inline-flex;align-items:center;justify-content:center;margin-top:24px;padding:14px 18px;background:#263a23;color:#fff;font-size:11px;font-weight:800;letter-spacing:.07em;text-decoration:none;border-radius:3px;min-height:44px}
.reinterpret:hover{background:#415a36}
</style>