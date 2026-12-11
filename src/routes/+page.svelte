<script lang="ts">
 let prompt = $state('');
 let aspect = $state('square');
 let loading = $state(false);
 let error = $state('');
 let image = $state('');
 let seed = $state<number | null>(null);
 async function generate() {
   if (!prompt.trim() || loading) return;
   loading = true; error = '';
   try {
     const response = await fetch('/api/generate', { method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({prompt,aspect}) });
     const result = await response.json();
     if (!response.ok) throw new Error(result.error || 'Generation failed');
     image = 'data:image/jpeg;base64,' + result.image; seed = result.seed;
   } catch (e) { error = e instanceof Error ? e.message : 'Generation failed'; }
   finally { loading = false; }
 }
</script>
<svelte:head><title>Gen — AI image studio</title><meta name="description" content="Image generation powered by Modal GPU inference." /></svelte:head>
<div class="shell">
 <header><strong class="brand">GEN<span>.</span></strong><small>IMAGE STUDIO / FLUX</small></header>
 <main>
  <section class="editor">
   <div class="eyebrow">01 / CREATE</div>
   <h1>Imagine<br/><em>anything.</em></h1>
   <p>Turn a thought into an image. Powered by FLUX on Modal.</p>
   <form onsubmit={(event)=>{event.preventDefault(); generate();}}>
    <label for="prompt">YOUR PROMPT</label>
    <textarea id="prompt" bind:value={prompt} maxlength="2000" rows="6" placeholder="A cinematic photograph of a brutalist building emerging from a misty forest, early morning light..." required></textarea>
    <label for="aspect">CANVAS FORMAT</label>
    <select id="aspect" bind:value={aspect}><option value="square">1:1 Square</option><option value="landscape">4:3 Landscape</option><option value="portrait">3:4 Portrait</option></select>
    <button disabled={loading || !prompt.trim()} type="submit">{loading ? 'GENERATING…' : 'GENERATE IMAGE →'}</button>
   </form>
   {#if error}<div class="error" role="alert">{error}</div>{/if}
   <small>Cold GPU workers can take longer. This is an MVP; add authentication before exposing it publicly.</small>
  </section>
  <section class="preview" aria-label="Generated image">
   <div class="previewtop"><span>02 / OUTPUT</span><span>{image ? 'READY' : 'AWAITING INPUT'}</span></div>
   {#if image}<img src={image} alt={prompt}/><div class="actions"><span>SEED / {seed ?? 'RANDOM'}</span><a href={image} download="gen-image.jpg">DOWNLOAD ↗</a></div>
   {:else if loading}<div class="placeholder"><div class="spinner"></div><span>CREATING YOUR IMAGE</span></div>
   {:else}<div class="placeholder"><div class="mark">✳</div><span>YOUR NEXT IMAGE STARTS HERE</span></div>{/if}
  </section>
 </main>
 <footer><span>GEN / EXPERIMENTAL IMAGE LAB</span><span>AWS × MODAL</span></footer>
</div>
<style>
 :global(*){box-sizing:border-box}:global(body){margin:0;background:#10100f;color:#f2f0e9;font-family:Inter,ui-sans-serif,system-ui,sans-serif}:global(button),:global(textarea),:global(select){font:inherit}
 .shell{max-width:1450px;margin:auto;min-height:100vh;display:flex;flex-direction:column;padding:0 38px}header,footer{display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid #353530;padding:24px 0}footer{border-bottom:0;border-top:1px solid #353530;color:#888881;font-size:11px;letter-spacing:.15em;margin-top:auto}
 .brand{font-size:26px;letter-spacing:-.08em}.brand span{color:#dfef7c}small,.eyebrow,.previewtop,label{font-size:11px;letter-spacing:.13em;color:#9b9b92}main{display:grid;grid-template-columns:minmax(310px,.82fr) minmax(0,1.18fr);gap:60px;padding:66px 0 90px;align-items:start}
 h1{font-size:clamp(54px,6vw,100px);font-weight:650;letter-spacing:-.085em;line-height:.97;margin:30px 0}h1 em{color:#ddec7e;font-style:normal}p{color:#a6a69c;line-height:1.6;margin-bottom:48px;font-size:14px}form{display:flex;flex-direction:column;gap:14px}label{margin-top:9px;font-weight:700}
 textarea,select{width:100%;background:#1b1b19;border:1px solid #41413b;color:#f6f4ee;border-radius:5px;padding:16px;outline:0}textarea{resize:vertical;min-height:150px;line-height:1.55}textarea:focus,select:focus{border-color:#ddec7e}
 button{margin-top:12px;background:#ddec7e;border:0;padding:19px;color:#171913;font-weight:800;font-size:12px;letter-spacing:.1em;cursor:pointer;border-radius:4px}button:disabled{opacity:.45;cursor:not-allowed}.error{color:#ffc7ad;font-size:13px;margin-top:17px}.editor>small{display:block;line-height:1.7;margin-top:22px;letter-spacing:0}
 .preview{background:#1b1b19;border:1px solid #353530;padding:15px;min-height:550px}.previewtop{display:flex;justify-content:space-between;padding:6px 4px 20px}.preview img{display:block;width:100%;height:auto;max-height:790px;object-fit:contain}
 .placeholder{min-height:550px;background:repeating-linear-gradient(45deg,#21211e,#21211e 1px,#242420 1px,#242420 16px);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:22px;color:#aaa99c;font-size:10px;letter-spacing:.2em;text-align:center}.mark{font-size:125px;color:#515148}.spinner{width:70px;height:70px;border:2px solid #ddec7e;border-left-color:transparent;border-radius:50%;animation:spin 1s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}
 .actions{display:flex;justify-content:space-between;align-items:center;margin:18px 3px 4px;font-size:11px;letter-spacing:.1em;color:#aaa99c}.actions a{color:#ddec7e;text-decoration:none;font-weight:800}@media(max-width:800px){.shell{padding:0 20px}main{display:flex;flex-direction:column;gap:35px;padding:38px 0}.editor,.preview{width:100%}.preview,.placeholder{min-height:350px}h1{font-size:64px}}
</style>