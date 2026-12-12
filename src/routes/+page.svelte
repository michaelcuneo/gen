<script lang="ts">
  import { onMount } from 'svelte';
  type Mode = 'design' | 'photography' | 'fast' | 'edit';
  type Aspect = 'square' | 'landscape' | 'portrait' | 'wide' | 'tall';
  type Resolution = 'small' | 'medium' | 'large' | '4k' | '6k' | '8k';
  type Quality = 'draft' | 'standard' | 'high';
  type Result = {image:string; mime:string; seed:number; model:string; width:number; height:number; prompt:string; mode:Mode; at:number};
  const modes = [
    { id: 'design' as Mode, name: 'Design', subtitle: 'Art direction, graphics & type', model: 'Qwen Image 2512', symbol: '◈' },
    { id: 'photography' as Mode, name: 'Photography', subtitle: 'Realism, mood & cinematic light', model: 'FLUX.2 Klein 4B', symbol: '◎' },
    { id: 'fast' as Mode, name: 'Fast', subtitle: 'Explore ideas at speed', model: 'FLUX.1 Schnell', symbol: '↗' }
  ];
  const ratios: {id:Aspect;label:string;ratio:number}[] = [
    {id:'square',label:'1:1',ratio:1},
    {id:'landscape',label:'4:3',ratio:4/3},
    {id:'portrait',label:'3:4',ratio:3/4},
    {id:'wide',label:'16:9',ratio:16/9},
    {id:'tall',label:'9:16',ratio:9/16}
  ];
  const resolutionSizes:Record<Resolution,number> = {small:640,medium:896,large:1152,'4k':3840,'6k':5760,'8k':7680};
  const upscaleResolutions = new Set<Resolution>(['4k','6k','8k']);
  const resolutionOptions:{id:Resolution;label:string;detail:string}[] = [
    {id:'small',label:'Small',detail:'0.4 MP'},
    {id:'medium',label:'Medium',detail:'0.8 MP'},
    {id:'large',label:'Large',detail:'1.3 MP'},
    {id:'4k',label:'4K',detail:'Upscaled'},
    {id:'6k',label:'6K',detail:'Upscaled'},
    {id:'8k',label:'8K',detail:'Upscaled'}
  ];
  const qualityOptions:{id:Quality;name:string;detail:string}[] = [
    {id:'draft',name:'Draft',detail:'Quick iteration'},
    {id:'standard',name:'Standard',detail:'Balanced'},
    {id:'high',name:'High',detail:'Maximum detail'}
  ];
  let mode = $state<Mode>('design');
  let prompt = $state('');
  let promptExpanded = $state(false);
  let sourceImage = $state<{id:string;url:string;prompt:string} | null>(null);
  let memoryEnabled = $state(false);
  let memoryNotes = $state('');
  let memoryBusy = $state(false);
  let memoryNotice = $state('');
  onMount(async () => {
    try {
      const response = await fetch('/api/memory');
      if (response.ok) {
        const data = await response.json();
        memoryNotes = data.notes || '';
        memoryEnabled = Boolean(memoryNotes);
      }
    } catch { /* memory remains optional */ }
    const id = new URLSearchParams(window.location.search).get('source');
    if (!id) return;
    try {
      const response = await fetch('/api/gallery/' + encodeURIComponent(id));
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Reference unavailable');
      sourceImage = {id, url:data.url, prompt:data.prompt};
      prompt = data.prompt || '';
      mode = 'edit';
    } catch (cause) { error = cause instanceof Error ? cause.message : 'Unable to load reference image'; }
  });
  async function saveMemory() {
    memoryBusy = true;
    memoryNotice = '';
    try {
      const response = await fetch('/api/memory', {
        method:'PUT',headers:{'content-type':'application/json'},
        body:JSON.stringify({notes:memoryNotes})
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Unable to save memory');
      memoryNotice = 'Creative memory saved to your account.';
    } catch (cause) { memoryNotice = cause instanceof Error ? cause.message : 'Could not save memory'; }
    finally { memoryBusy = false; }
  }
  function clearReference() {
    sourceImage = null;
    if (mode === 'edit') mode = 'design';
    history.replaceState({}, '', '/');
  }
  let aspect = $state<Aspect>('wide');
  let resolution = $state<Resolution>('8k');
  let quality = $state<Quality>('high');
  let generating = $state(false);
  let jobStatus = $state('');
  let progressStage = $state('queued');
  let progressPercent = $state<number | null>(null);
  let progressStep = $state(0);
  let progressTotal = $state(0);
  let error = $state('');
  let results = $state<Result[]>([]);
  let active = $state(0);
  let cancelled = false;
  let stopController: AbortController | null = null;
  const currentMode = $derived(mode === 'edit'
    ? {id:'edit' as Mode,name:'Reinterpret',subtitle:'Transform a gallery image',model:'Qwen Image Edit 2511',symbol:'◇'}
    : modes.find((entry) => entry.id === mode)!);
  const currentRatio = $derived(ratios.find((entry) => entry.id === aspect)!);
  const pixelWidth = $derived(upscaleResolutions.has(resolution) ? (currentRatio.ratio >= 1 ? resolutionSizes[resolution] : Math.round(resolutionSizes[resolution] * currentRatio.ratio / 16) * 16) : Math.round(Math.sqrt(resolutionSizes[resolution]**2 * currentRatio.ratio)/16)*16);
  const pixelHeight = $derived(upscaleResolutions.has(resolution) ? (currentRatio.ratio < 1 ? resolutionSizes[resolution] : Math.round(resolutionSizes[resolution] / currentRatio.ratio / 16) * 16) : Math.round(Math.sqrt(resolutionSizes[resolution]**2 / currentRatio.ratio)/16)*16);
  const selected = $derived(results[active] ?? null);
  function sleep(ms:number) { return new Promise<void>(resolve => setTimeout(resolve,ms)); }
  async function generate() {
    if (!prompt.trim() || generating) return;
    if (mode === 'edit' && !sourceImage) { error = 'Choose a source image from your gallery.'; return; }
    generating = true;
    cancelled = false;
    error = '';
    jobStatus = 'Submitting generation';
    progressStage = 'queued';
    progressPercent = null;
    progressStep = 0;
    progressTotal = 0;
    const settings = {prompt:prompt.trim(),mode,aspect,resolution,quality,
      useMemory:memoryEnabled, ...(mode === 'edit' && sourceImage ? {sourceId:sourceImage.id} : {})};
    try {
      stopController = new AbortController();
      const submitted = await fetch('/api/generate',{
        method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify(settings),signal:stopController.signal
      });
      const initial = await submitted.json();
      if (!submitted.ok || !initial.id) throw new Error(initial.error || 'Could not submit the job');
      jobStatus = 'Queued on Modal GPU';
      while (!cancelled) {
        await sleep(2500);
        if (cancelled) break;
        const response = await fetch('/api/generate/' + encodeURIComponent(initial.id),{
          signal:stopController.signal
        });
        const progress = await response.json();
        if (!response.ok) throw new Error(progress.error || 'Could not check generation status');
        progressStage = String(progress.stage || 'queued');
        if (typeof progress.percent === 'number') progressPercent = progress.percent;
        if (typeof progress.step === 'number') progressStep = progress.step;
        if (typeof progress.total === 'number') progressTotal = progress.total;
        jobStatus = typeof progress.message === 'string' ? progress.message : 'Waiting for GPU worker';
        if (progress.status === 'failed') throw new Error(progress.error || 'Image generation failed');
        if (progress.status === 'completed') {
          if (!progress.image) throw new Error('Generator returned an empty image');
          results = [{
            image:'data:' + (progress.mime || 'image/png') + ';base64,' + progress.image,
            mime:progress.mime || 'image/png',
            seed:progress.seed,
            model:progress.model || currentMode.model,
            width:progress.width, height:progress.height,
            prompt:settings.prompt,mode:settings.mode,at:Date.now()
          },...results].slice(0,12);
          active = 0;
          jobStatus = 'Complete';
          break;
        }

      }
    } catch (cause) {
      if (!cancelled) error = cause instanceof Error ? cause.message : 'Generation failed';
    } finally {
      generating = false;
      stopController = null;
    }
  }
  function stop() {
    cancelled = true;
    stopController?.abort();
    generating = false;
    jobStatus = 'Stopped watching job';
  }
  function usePrompt(value:Result) {
    prompt = value.prompt;
    mode = value.mode === 'edit' ? 'design' : value.mode;
    window.scrollTo({top:0,behavior:'smooth'});
  }
</script>

<svelte:head>
  <title>Gen — Creative image studio</title>
  <meta name="description" content="Image generation studio for design, photography and rapid exploration." />
</svelte:head>

<div class="app">
  <div class="workspace">
    <header class="topbar">
      <div class="studioidentity"><a class="brand" href="/" aria-label="Gen studio home">g<span>.</span></a><strong>IMAGE STUDIO</strong></div>
      <div class="topright"><span class="indicator"></span><a href="/gallery" class="gallerylink">MY GALLERY ↗</a><form method="POST" action="/logout"><button class="signout" type="submit">SIGN OUT</button></form></div>
    </header>
    <div class="content">
      <div class="layout">
        <section class="controls" aria-label="Generation settings">
          <div class="sectionhead">ENGINE</div>
          <div class="modes" role="group" aria-label="Image generation mode">
            {#each modes as item}
              <button class:chosen={mode === item.id} class="mode" type="button" onclick={() => mode = item.id} aria-pressed={mode === item.id}>
                <span class="modeicon">{item.symbol}</span>
                <span class="modecopy"><strong>{item.name}</strong><small>{item.subtitle}</small></span>
                <span class="radiodot" aria-hidden="true"></span>
              </button>
            {/each}
          </div>
          <div class="enginefoot"><span>ACTIVE MODEL</span><strong>{currentMode.model}</strong></div>
          {#if sourceImage}
            <div class="referencecard">
              <img src={sourceImage.url} alt="Reference from your gallery"/>
              <div><strong>REINTERPRETING</strong><small>Your original gallery image is the visual reference.</small>
                <button type="button" onclick={clearReference}>REMOVE REFERENCE ✕</button>
              </div>
            </div>
          {/if}
          <details class="memorybox">
            <summary class="memorysummary">CREATIVE MEMORY <span>OPTIONAL <span aria-hidden="true">⌄</span></span></summary>
            <div class="memoryheader"><div><strong>CREATIVE MEMORY</strong><small>Personal art direction, saved across sessions</small></div>
              <label class="memoryswitch"><input type="checkbox" bind:checked={memoryEnabled}/> USE</label>
            </div>
            <label for="memory-notes" class="memorylabel">PREFERENCES TO REMEMBER</label>
            <textarea id="memory-notes" bind:value={memoryNotes} maxlength="1500" placeholder="e.g. Minimal compositions, expressive typography, soft editorial lighting."></textarea>
            <div class="memoryfooter"><small>{memoryNotes.length} / 1500</small><button type="button" disabled={memoryBusy} onclick={saveMemory}>{memoryBusy ? 'SAVING…' : 'SAVE MEMORY'}</button></div>
            {#if memoryNotice}<p role="status">{memoryNotice}</p>{/if}
          </details>

          <div class="sectionhead prompthead">PROMPT</div>
          <div class="promptbox">
            <label for="prompt">DESCRIBE YOUR IMAGE</label>
            <textarea id="prompt" bind:value={prompt} maxlength="12000" class:expanded={promptExpanded} placeholder={mode === 'edit' ? 'Describe what should change about the reference image while keeping what matters…' : mode === 'design' ? 'An editorial poster with expressive typography, bold geometry and a sophisticated visual hierarchy…' : mode === 'photography' ? 'A cinematic portrait shot on medium format, natural window light, beautifully textured shadows…' : 'An impossible architectural structure in a field of wildflowers…'}></textarea>
            <div class="promptfooter"><button class="expandprompt" type="button" onclick={() => promptExpanded = !promptExpanded}>{promptExpanded ? "COLLAPSE EDITOR" : "EXPAND EDITOR"}</button><span>{prompt.length.toLocaleString()} / 12,000</span></div>
          </div>

          <div class="sectionhead settingshead">OUTPUT</div>
          <div class="settinglabel"><strong>Aspect ratio</strong><small>Choose your canvas</small></div>
          <div class="ratios" role="group" aria-label="Aspect ratio">
            {#each ratios as item}
              <button type="button" class:active={aspect === item.id} onclick={() => aspect = item.id} aria-label={item.label} aria-pressed={aspect === item.id}>
                <span class="ratioicon" style:aspect-ratio={item.ratio}></span><span>{item.label}</span>
              </button>
            {/each}
          </div>
          <div class="settinglabel spaced"><strong>Resolution</strong><small>Output size</small></div>
          <div class="choicegrid" role="group" aria-label="Resolution">
            {#each resolutionOptions as item}
              <button type="button" class:selected={resolution === item.id} onclick={() => resolution = item.id as Resolution} aria-pressed={resolution === item.id}><strong>{item.label}</strong><span>{item.detail}</span></button>
            {/each}
          </div>
          <div class="dimensions">EXPORT DIMENSIONS <strong>{pixelWidth} × {pixelHeight} px</strong></div>
          {#if upscaleResolutions.has(resolution)}
            <p class="resolutionnote">4K and above use a 1536px native render followed by high-quality Lanczos enlargement. These are export dimensions, not native AI detail.</p>
          {/if}
          <div class="settinglabel spaced"><strong>Quality</strong><small>Rendering effort</small></div>
          <div class="choicegrid" role="group" aria-label="Quality">
            {#each qualityOptions as item}
              <button type="button" class:selected={quality === item.id} onclick={() => quality = item.id} aria-pressed={quality === item.id}><strong>{item.name}</strong><span>{item.detail}</span></button>
            {/each}
          </div>
          {#if mode === 'fast' || mode === 'photography'}<p class="qualitynote">Distilled FLUX models are optimised for a small number of steps. Resolution has a larger impact than quality presets.</p>{/if}
          <div class="submitrow">
            <button class="generate" type="button" onclick={generate} disabled={!prompt.trim() || generating || (mode === 'edit' && !sourceImage)}><span>{generating ? 'CREATING IMAGE' : 'GENERATE IMAGE'}</span><span class="generatearrow">{generating ? '◌' : '↗'}</span></button>
            {#if generating}
              <div class="mobileprogress" role="status" aria-live="polite">
                <div class="mobileprogressline"><strong>{jobStatus}</strong><span>{progressPercent !== null ? progressPercent + '%' : 'Preparing'}</span></div>
                {#if progressPercent !== null}
                  <progress max="100" value={progressPercent} aria-label="Rendering progress">{progressPercent}%</progress>
                {:else}
                  <div class="mobileindeterminate" aria-hidden="true"><span></span></div>
                {/if}
              </div>
              <button class="stop" type="button" onclick={stop}>Stop watching</button>
            {/if}
          </div>
          {#if error}<p class="error" role="alert">{error}</p>{/if}
        </section>

        <section class="canvasarea" aria-label="Your creations">
          <div class="canvashead"><div><strong>CANVAS</strong></div><span class="canvasmeta">{results.length ? results.length + ' / SESSION OUTPUTS' : 'READY FOR YOUR FIRST IDEA'}</span></div>
          <div class="canvas" class:hasimage={!!selected}>
            {#if generating}
              <div class="empty loading" role="status" aria-live="polite">
                <div class="loadingmark"><span></span><span></span><span></span></div>
                <h2>Making it real<span class="ellipsis">…</span></h2>
                <div class="progressphase">{progressStage === 'queued' ? 'WAITING FOR GPU' : progressStage === 'preparing' ? 'PREPARING MODEL' : progressStage === 'rendering' ? 'RENDERING IMAGE' : progressStage === 'upscaling' ? 'UPSCALING IMAGE' : progressStage === 'finalizing' ? 'FINISHING IMAGE' : 'PROCESSING'}</div>
                <p>{jobStatus}</p>
                {#if progressPercent !== null}
                  <div class="progressnumber">{progressPercent}%</div>
                  <progress class="realprogress" max="100" value={progressPercent} aria-label="Image rendering progress">{progressPercent}%</progress>
                  <small>{progressTotal ? `${progressStep} of ${progressTotal} diffusion steps` : 'Finalising image'}</small>
                {:else}
                  <div class="loadline"><div></div></div>
                  <small>Waiting for the model to load. Progress will appear when rendering starts.</small>
                {/if}
              </div>
            {:else if selected}
              <img class="heroimage" src={selected.image} alt={selected.prompt}/>
            {:else}
              <div class="empty">
                <div class="emptymark" aria-hidden="true">+</div>
                <h2>Canvas ready</h2>
                <p>Enter a prompt and generate an image.</p>
              </div>
            {/if}
          </div>
          {#if selected && !generating}
            <div class="resultbar">
              <div class="resultinfo"><span class="successdot"></span><strong>RENDER COMPLETE</strong><span>{selected.width} × {selected.height}</span><span>{selected.model}</span></div>
              <a class="download" href={selected.image} download={'gen-' + selected.seed + '.jpg'}>DOWNLOAD JPG <span>↗</span></a>
            </div>
            <div class="resultprompt"><span>PROMPT</span><p>{selected.prompt}</p><button type="button" onclick={() => usePrompt(selected)}>REUSE ↗</button></div>
          {:else}
            <div class="underbar"><span>CREATIVE COMPUTE / AWS × MODAL</span><span>JPEG OUTPUT</span></div>
          {/if}
          {#if results.length > 1}
            <div class="historyhead">RECENT CREATIONS <span>THIS SESSION</span></div>
            <div class="gallery">
              {#each results as item, index}
                <button type="button" class:current={active === index} aria-label={'View creation ' + (index+1)} onclick={() => active = index}><img src={item.image} alt={item.prompt}/></button>
              {/each}
            </div>
          {/if}
        </section>
      </div>
    </div>
  </div>
</div>
<style>
  :global(*){box-sizing:border-box} :global(html){background:#f4f2ed} :global(body){margin:0;color:#20231e;font-family:Inter,Arial,Helvetica,sans-serif;-webkit-font-smoothing:antialiased} :global(button),:global(textarea){font:inherit} :global(button){cursor:pointer} :global(button:focus-visible),:global(textarea:focus-visible),:global(a:focus-visible){outline:3px solid #8b9e41;outline-offset:3px}
  .app{min-height:100vh;display:flex}.rail{width:72px;background:#1e231b;color:#e9f1ca;flex-shrink:0;display:flex;align-items:center;flex-direction:column;padding:23px 0;position:sticky;top:0;height:100vh}.brand{font-size:40px;line-height:1;font-weight:850;letter-spacing:-.13em;text-decoration:none;color:inherit}.brand span{color:#c9e394}.railword{writing-mode:vertical-rl;font-size:10px;letter-spacing:.3em;margin:auto;opacity:.5}.railend{font-size:10px;letter-spacing:.12em;opacity:.55}
  .workspace{min-width:0;flex:1}.topbar{height:73px;border-bottom:1px solid #dcded5;display:flex;justify-content:space-between;align-items:center;padding:0 42px}.breadcrumb,.topright{font-size:11px;letter-spacing:.12em}.breadcrumb{display:flex;gap:18px;color:#85897f}.breadcrumb strong{color:#242920;font-weight:700}.slash{color:#babdb1}.topright{display:flex;align-items:center;gap:10px;font-weight:700}.indicator,.successdot{display:inline-block;width:7px;height:7px;border-radius:50%;background:#8ba14d}.version{color:#a2a69b}.content{max-width:1700px;padding:54px 52px 95px;margin:auto}.intro{display:flex;justify-content:space-between;align-items:end;margin-bottom:48px}.kicker{display:flex;align-items:center;gap:12px;font-size:10px;letter-spacing:.2em;font-weight:750;color:#707669}.kickerline{width:26px;height:1px;background:#7e866d}h1{font-weight:580;font-size:clamp(35px,4.3vw,70px);letter-spacing:-.065em;line-height:1.05;margin:17px 0 13px}h1 i,.empty h2 i{font-style:normal;color:#83945e}.intro p{margin:0;color:#7b8076;font-size:14px}.introcorner{text-align:right;font-size:10px;line-height:1.7;letter-spacing:.13em;font-weight:700;color:#9b9f93}
  .layout{display:grid;grid-template-columns:minmax(360px,440px) minmax(0,1fr);gap:34px;align-items:start}.controls{background:#fff;border:1px solid #e0e2da;padding:26px 25px 28px;box-shadow:0 12px 40px #2b33270a}.sectionhead{display:flex;align-items:center;gap:12px;font-size:11px;font-weight:800;letter-spacing:.11em}.sectionhead>span,.sectionnum{color:#81935d;font-weight:800}.modes{display:grid;gap:8px;margin-top:20px}.mode{width:100%;display:flex;align-items:center;text-align:left;gap:16px;background:#f7f8f5;border:1px solid #e8eae3;border-radius:5px;padding:14px;color:#23271f;transition:background .2s,border-color .2s}.mode:hover{background:#f0f4e8}.mode.chosen{border-color:#81955e;background:#f2f6e9}.modeicon{width:45px;height:45px;display:grid;place-items:center;font-size:28px;background:#e6e8e0;border-radius:4px;font-weight:400}.chosen .modeicon{background:#dce9c1;color:#465c2f}.modecopy{display:flex;flex:1;flex-direction:column;gap:5px}.modecopy strong{font-size:13px}.modecopy small{font-size:11px;color:#8d9385}.radiodot{width:16px;height:16px;border-radius:50%;border:1px solid #c9cec3}.chosen .radiodot{border:5px solid #7b9753}.enginefoot{display:flex;justify-content:space-between;gap:8px;margin-top:14px;font-size:10px;letter-spacing:.07em;color:#8d9289}.enginefoot strong{color:#5f7750}.prompthead,.settingshead{margin-top:34px;border-top:1px solid #e6e9e2;padding-top:26px}.promptbox{border:1px solid #dde1d9;border-radius:4px;margin-top:19px;padding:13px;background:#fafbf9}.promptbox label{font-size:10px;letter-spacing:.12em;font-weight:800;color:#7a8273}.promptbox textarea{display:block;resize:vertical;min-height:150px;width:100%;border:0;background:transparent;outline:none!important;padding:12px 0;line-height:1.65;font-size:13px;color:#222}.promptbox textarea::placeholder{color:#a5aa9f}.promptfooter{display:flex;justify-content:space-between;gap:8px;color:#999e96;font-size:10px}.settinglabel{margin:21px 0 12px;display:flex;justify-content:space-between;align-items:center;gap:10px}.settinglabel strong{font-size:12px}.settinglabel small{font-size:11px;color:#979d90}.settinglabel.spaced{margin-top:23px}.ratios{display:grid;grid-template-columns:repeat(5,1fr);gap:7px}.ratios button{height:69px;border:1px solid #e3e5dd;background:#fafbf9;border-radius:4px;display:flex;align-items:center;justify-content:center;gap:8px;flex-direction:column;font-size:10px;color:#7f8778}.ratios button.active,.choicegrid button.selected{border-color:#7e9656;background:#f1f6e8;color:#3e5736}.ratioicon{height:19px;max-width:31px;max-height:26px;width:auto;min-width:11px;border:1.5px solid currentColor;background:#e5e8df;display:block}.ratios button.active .ratioicon{background:#cfdfa9}.choicegrid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px}.choicegrid button{min-width:0;text-align:left;border:1px solid #e3e5dd;background:#fafbf9;border-radius:4px;padding:13px 10px;display:flex;flex-direction:column;gap:6px}.choicegrid button strong{font-size:12px}.choicegrid button span{font-size:10px;color:#91968c;white-space:nowrap}.dimensions{display:flex;align-items:center;justify-content:space-between;margin-top:12px;color:#9aa091;font-size:9px;letter-spacing:.08em}.dimensions strong{color:#526a42;font-size:11px}.resolutionnote{font-size:11px;line-height:1.5;color:#667b58;margin:13px 0 0}.qualitynote{font-size:11px;line-height:1.5;color:#93998c;margin:14px 0 0}.submitrow{margin-top:27px}.generate{width:100%;border:0;background:#202a1c;color:#ecf5de;display:flex;justify-content:space-between;align-items:center;border-radius:4px;padding:19px 19px 19px 23px;letter-spacing:.11em;font-weight:800;font-size:12px;transition:background .2s}.generate:hover:not(:disabled){background:#394b2b}.generate:disabled{opacity:.55;cursor:not-allowed}.generatearrow{font-size:22px;font-weight:400}.stop{border:0;background:transparent;color:#7b8275;margin-top:10px;padding:9px;font-size:11px}.error{color:#a02e24;line-height:1.5;font-size:12px}
  .canvasarea{min-width:0}.canvashead{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:5px 0 18px;border-bottom:1px solid #dcded5;font-size:11px;letter-spacing:.11em}.canvashead>div{display:flex;gap:12px}.canvasmeta{color:#94998d;font-size:10px}.canvas{background:#e9eae3;border:1px solid #e0e2db;margin-top:17px;min-height:560px;display:flex;align-items:center;justify-content:center;overflow:hidden;position:relative}.canvas.hasimage{background:#20231e}.heroimage{max-width:100%;max-height:760px;width:auto;height:auto;display:block;object-fit:contain}.empty{text-align:center;width:100%;min-height:560px;display:flex;flex-direction:column;justify-content:center;align-items:center;padding:35px}.emptyart{position:relative;width:178px;height:178px;margin-bottom:35px}.artframe{width:120px;height:120px;position:absolute;border:1px solid #b6c2a7;transform:rotate(-13deg);left:25px;top:25px}.artframe.two{transform:rotate(14deg);border-color:#c4c9bb}.artcircle{position:absolute;width:76px;height:76px;border:1px solid #9aaa8d;border-radius:50%;left:47px;top:46px}.emptyart span{position:absolute;left:70px;top:61px;color:#91a777;font-size:39px}.empty h2{font-size:clamp(24px,2.5vw,35px);letter-spacing:-.04em;line-height:1.18;font-weight:550;margin:0}.empty p{font-size:13px;color:#92998d;margin-top:18px}.underbar,.resultbar{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:18px 2px;color:#999e92;font-size:10px;letter-spacing:.1em}.resultbar{flex-wrap:wrap;border-bottom:1px solid #dfe2d8}.resultinfo{display:flex;gap:14px;align-items:center;flex-wrap:wrap}.resultinfo strong{color:#526b43;font-size:10px}.download{background:#202a1c;color:#fff;text-decoration:none;padding:12px 14px;border-radius:3px;font-size:10px;font-weight:800}.download span{font-size:17px;margin-left:15px}.resultprompt{display:flex;align-items:start;gap:14px;padding:17px 0;font-size:11px}.resultprompt>span{color:#899082;font-weight:800;font-size:10px;letter-spacing:.1em}.resultprompt p{margin:0;flex:1;line-height:1.6;color:#60695b}.resultprompt button{border:0;background:none;color:#526b43;font-size:10px;font-weight:800}.loadingmark{display:flex;gap:8px;margin-bottom:28px}.loadingmark span{width:15px;height:15px;border-radius:50%;background:#98ae81;animation:pulse 1.5s infinite}.loadingmark span:nth-child(2){animation-delay:.2s}.loadingmark span:nth-child(3){animation-delay:.4s}@keyframes pulse{0%,80%,100%{opacity:.25;transform:scale(.75)}40%{opacity:1;transform:scale(1)}}.loadline{width:min(280px,80%);height:3px;background:#d6dbc9;overflow:hidden;margin:10px 0 22px}.loadline div{height:100%;background:#7c965c;width:28%;animation:travel 2s ease-in-out infinite alternate}@keyframes travel{from{transform:translateX(-100%)}to{transform:translateX(370%)}}.loading small{font-size:11px;color:#9aa18e;line-height:1.6}.historyhead{display:flex;justify-content:space-between;margin-top:20px;font-size:10px;letter-spacing:.13em;font-weight:700}.historyhead span{color:#9ca195}.gallery{display:flex;gap:10px;overflow-x:auto;padding:14px 0}.gallery button{padding:0;border:3px solid transparent;width:90px;height:90px;flex-shrink:0;background:#dfe1d8}.gallery button.current{border-color:#769252}.gallery img{width:100%;height:100%;object-fit:cover}
  footer{display:flex;justify-content:space-between;gap:12px;border-top:1px solid #dce0d5;padding:20px 44px;color:#9ba094;font-size:9px;letter-spacing:.13em}
  @media(max-width:1180px){.content{padding:40px 26px 65px}.layout{grid-template-columns:minmax(310px,380px) minmax(0,1fr);gap:18px}.controls{padding:22px 19px}.canvas,.empty{min-height:470px}.topbar{padding:0 26px}}
  @media(max-width:900px){.layout{grid-template-columns:1fr}.controls{max-width:none}.canvas,.empty{min-height:430px}.introcorner{display:none}.content{padding:33px 22px 65px}}
  @media(max-width:560px){.rail{width:45px}.rail .brand{font-size:30px}.topbar{height:60px;padding:0 15px}.topright{font-size:9px}.breadcrumb{font-size:9px;gap:7px}.content{padding:26px 13px 50px}.intro{margin-bottom:27px}.intro h1{font-size:38px}.controls{padding:18px 14px}.mode{gap:10px}.modeicon{width:37px;height:37px}.modecopy small{font-size:10px}.choicegrid button{padding:10px 7px}.choicegrid button span{font-size:9px}.ratios{gap:4px}.canvas,.empty{min-height:340px}.emptyart{transform:scale(.7);margin-bottom:0}.empty h2{font-size:24px}.canvasmeta{font-size:8px}footer{padding:18px 15px;flex-wrap:wrap}footer span:nth-child(2){display:none}}

  .progressphase{font-size:10px;font-weight:800;letter-spacing:.18em;color:#71885c;margin:20px 0 0}
  .progressnumber{font-size:clamp(48px,7vw,80px);font-weight:650;letter-spacing:-.07em;color:#526d43;line-height:1.1;margin:8px 0 20px}
  .realprogress{appearance:none;width:min(330px,90%);height:8px;border:0;border-radius:10px;background:#d4d9cd;overflow:hidden;margin-bottom:14px}
  .realprogress::-webkit-progress-bar{background:#d4d9cd;border-radius:10px}
  .realprogress::-webkit-progress-value{background:#7e9c55;border-radius:10px;transition:width .4s ease}
  .realprogress::-moz-progress-bar{background:#7e9c55;border-radius:10px}
  @media (max-width:700px) {\n    .topright{gap:8px}.gallerylink,.signout{font-size:9px}
    .app{display:block}
    .rail{position:relative;width:100%;height:54px;flex-direction:row;padding:0 18px;justify-content:space-between}
    .railword{writing-mode:horizontal-tb;margin:0;font-size:9px}
    .railend{font-size:9px}
    .brand{font-size:30px}
    .topbar{height:46px;padding:0 15px}
    .content{padding:24px 14px 45px}
    .intro{margin-bottom:22px}
    .intro h1{font-size:clamp(34px,9vw,46px);line-height:1.04}
    .intro p{font-size:12px}
    .layout{display:flex;flex-direction:column;gap:24px}
    .controls,.canvasarea{width:100%;min-width:0}
    .controls{padding:18px 15px 22px}
    .modes{grid-template-columns:repeat(3,minmax(0,1fr));gap:7px}
    .mode{padding:12px 7px;min-width:0;flex-direction:column;align-items:flex-start;gap:7px;min-height:105px}
    .modeicon{height:30px;width:30px;font-size:21px}
    .modecopy{min-width:0}
    .modecopy strong{font-size:11px}
    .modecopy small{font-size:9px;line-height:1.3;overflow-wrap:anywhere}
    .radiodot{position:absolute;visibility:hidden}
    .enginefoot{margin-top:12px}
    .prompthead,.settingshead{margin-top:23px;padding-top:20px}
    .promptbox textarea{min-height:115px;font-size:16px}
    .ratios button{min-width:0;height:62px}
    .choicegrid button{min-height:59px}
    .generate{min-height:54px;touch-action:manipulation}
    .canvas{min-height:300px}
    .empty{min-height:300px;padding:22px 12px}
    .emptyart{width:140px;height:140px;transform:scale(.72);margin:0 0 8px}
    .canvashead{padding:5px 0 12px}
    .canvasmeta{max-width:45%;text-align:right}
    .heroimage{max-height:70svh}
    .resultbar{align-items:flex-start}
    .resultinfo{flex:1;gap:8px;font-size:9px}
    .download{min-height:44px;display:flex;align-items:center}
    .resultprompt{flex-wrap:wrap}
    .resultprompt p{flex-basis:70%}
    footer{padding:18px 16px}
  }
  @media (prefers-reduced-motion:reduce) {
    .loadline div,.loadingmark span{animation:none}
    .realprogress::-webkit-progress-value{transition:none}
  }

.gallerylink{color:#3b5830;text-decoration:none;font-size:10px;letter-spacing:.1em;font-weight:800;white-space:nowrap}.signout{border:0;background:none;font:inherit;font-size:10px;letter-spacing:.1em;color:#7d8574;font-weight:800;cursor:pointer;white-space:nowrap}.topright{gap:14px}.mobileprogress{display:none;margin-top:14px;padding:12px;background:#f3f6ed;border:1px solid #d7dfcb;border-radius:4px}
  .mobileprogressline{display:flex;justify-content:space-between;gap:15px;color:#566949;font-size:11px;line-height:1.4;margin-bottom:10px}
  .mobileprogressline span{white-space:nowrap;font-weight:800}
  .mobileprogress progress{width:100%;height:8px;accent-color:#799851}
  .mobileindeterminate{width:100%;height:6px;background:#d7decf;overflow:hidden}
  .mobileindeterminate span{display:block;width:30%;height:100%;background:#799851;animation:travel 2s ease-in-out infinite alternate}
  @media(max-width:900px){.mobileprogress{display:block}}

  .referencecard{margin-top:15px;border:1px solid #adc095;background:#f1f5eb;border-radius:4px;padding:10px;display:flex;gap:12px;align-items:center}
  .referencecard img{width:76px;height:76px;object-fit:cover;border-radius:3px}
  .referencecard>div{display:flex;flex-direction:column;align-items:flex-start;gap:6px;flex:1;min-width:0}
  .referencecard strong{font-size:10px;letter-spacing:.12em;color:#4d6940}
  .referencecard small{font-size:11px;line-height:1.4;color:#697c5d}
  .referencecard button{font:inherit;border:0;background:none;font-size:10px;font-weight:800;color:#526b43;padding:4px 0}
  .memorybox{margin-top:24px;padding:15px;background:#f7f8f4;border:1px solid #dfe5d9;border-radius:4px}
  .memoryheader{display:flex;align-items:center;justify-content:space-between;gap:8px}
  .memoryheader>div{display:flex;flex-direction:column;gap:5px}
  .memoryheader strong{font-size:11px;letter-spacing:.08em}
  .memoryheader small{font-size:10px;color:#8c9685}
  .memoryswitch{display:flex;align-items:center;gap:6px;font-size:10px;font-weight:800;color:#46623c;cursor:pointer}
  .memoryswitch input{width:16px;height:16px;accent-color:#71924d}
  .memorylabel{display:block;margin-top:18px;font-size:9px;letter-spacing:.09em;font-weight:800;color:#77866b}
  .memorybox textarea{display:block;width:100%;min-height:84px;margin:9px 0 12px;padding:10px;border:1px solid #dce2d5;background:white;border-radius:3px;font:inherit;font-size:12px;line-height:1.5;resize:vertical}
  .memoryfooter{display:flex;align-items:center;justify-content:space-between;gap:12px}
  .memoryfooter small{color:#9aa391;font-size:10px}
  .memoryfooter button{background:#31452b;color:#fff;border:0;border-radius:3px;padding:10px 13px;font-size:10px;font-weight:800;cursor:pointer}
  .memoryfooter button:disabled{opacity:.55}
  .memorybox p{font-size:11px;color:#577244;line-height:1.4}

  /* Workspace-first layout: no marketing hero or ornamental sidebar. */
  .app{display:block;min-height:100dvh}
  .workspace{width:100%}
  .topbar{height:54px;padding:0 22px;background:#fff}
  .studioidentity{display:flex;align-items:center;gap:18px}
  .studioidentity .brand{color:#273421;font-size:31px;line-height:1}
  .studioidentity strong{font-size:10px;letter-spacing:.12em;font-weight:800;color:#606b58}
  .content{max-width:none;margin:0;padding:16px 18px 30px}
  .layout{grid-template-columns:minmax(330px,400px) minmax(0,1fr);gap:16px;align-items:start}
  .controls{padding:16px 16px 18px;box-shadow:none;border-radius:4px}
  .sectionhead{font-size:10px;letter-spacing:.1em}
  .modes{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;margin-top:11px}
  .mode{min-width:0;min-height:68px;gap:7px;padding:9px 7px;border-radius:3px;flex-direction:column;align-items:flex-start;position:relative}
  .modeicon{display:none}
  .modecopy{gap:4px}
  .modecopy strong{font-size:12px}
  .modecopy small{font-size:9px;line-height:1.3}
  .radiodot{position:absolute;top:11px;right:8px;width:11px;height:11px}
  .chosen .radiodot{border-width:3px}
  .enginefoot{margin-top:8px;font-size:9px}
  .prompthead,.settingshead{margin-top:16px;padding-top:14px}
  .promptbox{margin-top:10px;padding:9px 11px}
  .promptbox textarea{min-height:100px;padding:8px 0;font-size:14px;line-height:1.45}
  .settinglabel{margin:12px 0 7px}
  .settinglabel.spaced{margin-top:13px}
  .ratios{gap:5px}
  .ratios button{height:49px;gap:4px}
  .ratioicon{height:15px}
  .choicegrid{gap:5px}
  .choicegrid button{padding:9px 8px;min-height:48px;gap:3px}
  .choicegrid button strong{font-size:11px}
  .choicegrid button span{font-size:9px}
  .dimensions{margin-top:8px}
  .resolutionnote,.qualitynote{font-size:10px;margin:8px 0 0}
  .submitrow{margin-top:16px}
  .generate{padding:13px 16px;min-height:50px}
  .canvashead{padding:9px 0 12px}
  .canvas{margin-top:10px;min-height:calc(100dvh - 145px)}
  .canvas .empty{min-height:calc(100dvh - 145px)}
  .emptymark{font-size:55px;line-height:1;color:#9daa90;font-weight:200;margin-bottom:16px}
  .empty h2{font-size:23px}
  .empty p{margin-top:9px}
  .underbar,.resultbar{padding:11px 2px}
  .memorybox{padding:0;margin-top:12px}
  .memorysummary{display:flex;align-items:center;justify-content:space-between;padding:11px 12px;font-size:10px;letter-spacing:.08em;font-weight:800;cursor:pointer;list-style:none}
  .memorysummary::-webkit-details-marker{display:none}
  .memorysummary span{font-size:9px;color:#8e9787;font-weight:500}
  .memorybox>.memoryheader,.memorybox>.memorylabel,.memorybox>textarea,.memorybox>.memoryfooter,.memorybox>p{margin-left:12px;margin-right:12px}
  .memorybox textarea{width:calc(100% - 24px)}
  .memorybox .memoryheader{padding-top:10px;border-top:1px solid #e1e8da}
  .memorybox .memoryfooter{padding-bottom:12px}
  @media(max-width:900px){
    .topbar{height:50px;padding:0 14px}
    .content{padding:12px 12px 35px}
    .layout{display:grid;grid-template-columns:1fr;gap:16px}
    .controls{padding:14px}
    .canvas{min-height:45svh}
    .canvas .empty{min-height:45svh}
  }
  @media(min-width:680px) and (max-width:900px){
    .controls{display:block}
  }
  @media(max-width:560px){
    .studioidentity{gap:9px}
    .studioidentity .brand{font-size:27px}
    .studioidentity strong{font-size:9px}
    .topbar{height:50px;padding:0 10px}
    .topright{gap:7px}
    .content{padding:9px 9px 24px}
    .controls{padding:12px}
    .modes{gap:5px}
    .mode{min-height:66px;padding:9px 6px}
    .modecopy strong{font-size:11px}
    .modecopy small{font-size:9px}
    .canvas{min-height:40svh}
    .canvas .empty{min-height:40svh}
    .canvashead{padding:4px 0 10px}
    .promptbox textarea{font-size:16px}
  }

  /* Full-viewport studio: scrolling is confined to controls on desktop. */
  @media (min-width:901px) {
    :global(html),:global(body){height:100%;overflow:hidden}
    .app{height:100dvh;min-height:0;overflow:hidden}
    .workspace{height:100%;min-height:0;display:flex;flex-direction:column;overflow:hidden}
    .topbar{height:48px;min-height:48px;flex-shrink:0}
    .content{flex:1 1 auto;min-height:0;overflow:hidden;padding:9px 12px 10px}
    .layout{height:100%;min-height:0;grid-template-columns:clamp(330px,29vw,410px) minmax(0,1fr);gap:10px;align-items:stretch}
    .controls{height:100%;min-height:0;overflow-y:auto;overscroll-behavior:contain;scrollbar-gutter:stable;padding:12px 12px 14px}
    .canvasarea{height:100%;min-height:0;display:flex;flex-direction:column;overflow:hidden}
    .canvashead{flex:0 0 auto;padding:3px 0 9px}
    .canvas{flex:1 1 0;height:0;min-height:0;max-height:none;margin-top:7px;overflow:hidden}
    .canvas .empty{height:100%;min-height:0;max-height:100%;overflow:auto;padding:12px}
    .heroimage{display:block;max-width:100%;max-height:100%;width:auto;height:auto;object-fit:contain}
    .resultbar,.underbar{flex:0 0 auto;padding:8px 2px}
    .resultprompt{flex:0 0 auto;max-height:65px;overflow:auto;padding:8px 0}
    .historyhead{flex:0 0 auto;margin-top:7px}
    .gallery{flex:0 0 auto;max-width:100%;padding:6px 0;gap:7px}
    .gallery button{height:54px;width:54px}
    .promptbox textarea{min-height:76px}
    .prompthead,.settingshead{margin-top:12px;padding-top:11px}
    .memorybox{margin-top:8px}
    .settinglabel.spaced{margin-top:9px}
    .settinglabel{margin:9px 0 6px}
    .ratios button{height:43px}
    .choicegrid button{min-height:43px;padding:7px 8px}
    .submitrow{margin-top:11px}
  }
  /* Restore comfortable controls: full-height panel, not miniaturised UI. */
  @media (min-width:901px) {
    .layout{grid-template-columns:clamp(400px,36vw,540px) minmax(0,1fr);gap:14px}
    .controls{padding:20px 20px 24px;scrollbar-gutter:auto}
    .sectionhead{font-size:11px}
    .modes{gap:8px;margin-top:14px}
    .mode{min-height:88px;padding:14px 12px;gap:9px}
    .modecopy strong{font-size:14px}
    .modecopy small{font-size:11px;line-height:1.4}
    .radiodot{top:14px;right:12px;width:14px;height:14px}
    .chosen .radiodot{border-width:4px}
    .enginefoot{margin-top:12px;font-size:10px}
    .prompthead,.settingshead{margin-top:22px;padding-top:18px}
    .promptbox{margin-top:13px;padding:12px 14px}
    .promptbox textarea{min-height:138px;font-size:14px;line-height:1.55}
    .settinglabel{margin:17px 0 10px}
    .settinglabel.spaced{margin-top:19px}
    .ratios{gap:7px}
    .ratios button{height:60px}
    .ratioicon{height:19px}
    .choicegrid{gap:8px}
    .choicegrid button{min-height:62px;padding:12px 11px;gap:5px}
    .choicegrid button strong{font-size:12px}
    .choicegrid button span{font-size:10px}
    .dimensions{margin-top:11px}
    .resolutionnote,.qualitynote{font-size:11px;margin-top:12px}
    .memorybox{margin-top:15px}
    .submitrow{margin-top:20px}
    .generate{min-height:56px;padding:16px 20px}
  }
  @media (min-width:901px) and (max-width:1100px) {
    .layout{grid-template-columns:minmax(390px,43%) minmax(0,1fr)}
    .controls{padding:16px}
  }
  .promptbox textarea.expanded{min-height:clamp(280px,55dvh,750px);resize:vertical}
  .expandprompt{border:0;background:none;padding:3px 0;color:#496c39;font-size:10px;font-weight:800;letter-spacing:.04em;cursor:pointer}
  /* Phone/tablet: ordinary document scrolling and a proportionate preview. */
  @media (max-width:900px) {
    :global(html),:global(body){height:auto;overflow:auto}
    .app,.workspace{height:auto;min-height:100dvh;overflow:visible}
    .content,.layout,.controls,.canvasarea{height:auto;max-height:none;overflow:visible}
    .canvasarea{display:flex;flex-direction:column;min-width:0}
    .canvas{width:100%;height:auto;min-height:0;aspect-ratio:4/3;max-height:70svh;flex:none;overflow:hidden}
    .canvas .empty{width:100%;height:100%;min-height:0;padding:14px}
    .heroimage{max-width:100%;max-height:100%;object-fit:contain}
  }
</style>