<script lang="ts">
  import { enhance } from '$app/forms';
  let { form } = $props();
  let busy = $state(false);
  let email = $state('');
  let code = $state('');
  let codeError = $state('');
  function onCodeInput(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    code = input.value.replace(/[^0-9]/g, '').slice(0, 6);
    input.value = code;
    codeError = '';
  }
  function verifyCode(event: SubmitEvent) {
    if (!/^\d{6}$/.test(code)) {
      event.preventDefault();
      codeError = 'Enter all six digits from your email.';
    }
  }
  const sent = $derived(Boolean(form?.sent));
  $effect(() => { if (form?.email) email = form.email; });
</script>
<svelte:head><title>Sign in — Gen</title><meta name="description" content="Sign in to Gen using a code emailed to you." /></svelte:head>
<main><section>
  <a class="logo" href="/">g<span>.</span></a>
  <p class="eyebrow">PRIVATE CREATIVE WORKSPACE</p>
  <h1>{sent ? 'Check your inbox.' : 'Welcome back.'}</h1>
  <p class="sub">{sent ? 'Enter the six-digit code sent to your email address. It expires in 10 minutes.' : 'Sign in with a one-time email code. No password required.'}</p>
  {#if form?.message}<p class:error={!sent || form?.message?.includes('invalid') || form?.message?.includes('expired')} role="status">{form.message}</p>{/if}
  {#if sent}
    <form method="POST" action="?/verify" novalidate onsubmit={verifyCode} use:enhance={() => { busy=true; return async ({update}) => {await update();busy=false;};}}>
      <input type="hidden" name="email" value={email}/>
      <p class="toemail">{email}</p>
      <label for="code">YOUR SIX-DIGIT CODE</label>
      <input id="code" name="code" type="text" value={code} oninput={onCodeInput} inputmode="numeric" autocomplete="one-time-code" maxlength="12" placeholder="000000" aria-describedby="code-help" autofocus />
      <p id="code-help" class="helper">Paste or enter the six digits. Spaces and hyphens are removed automatically.</p>
      {#if codeError}<p class="error" role="alert">{codeError}</p>{/if}
      <button type="submit" disabled={busy || code.length !== 6}>{busy ? 'VERIFYING…' : 'VERIFY CODE →'}</button>
    </form>
    <form method="POST" action="?/request" use:enhance={() => {busy=true;return async ({update}) => {await update();busy=false;};}}>
      <input type="hidden" name="email" value={email}/>
      <button class="secondary" type="submit" disabled={busy}>SEND A NEW CODE</button>
    </form>
    <button class="back" type="button" onclick={() => location.href='/login'}>USE ANOTHER EMAIL</button>
  {:else}
    <form method="POST" action="?/request" use:enhance={() => {busy=true;return async ({update}) => {await update();busy=false;};}}>
      <label for="email">EMAIL ADDRESS</label>
      <input id="email" name="email" type="email" bind:value={email} autocomplete="email" required maxlength="254" placeholder="you@example.com" />
      <button type="submit" disabled={busy}>{busy ? 'SENDING CODE…' : 'EMAIL ME A CODE →'}</button>
    </form>
  {/if}
  <p class="small">Invite-only. Your creations stay in your private gallery.</p>
</section></main>
<style>
:global(body){margin:0;background:#f4f2ed;color:#20261f;font-family:Inter,Arial,sans-serif}:global(*){box-sizing:border-box}
main{min-height:100dvh;display:grid;place-items:center;padding:18px}section{width:min(100%,440px);padding:clamp(24px,5vw,48px);background:#fff;border:1px solid #e1e4da}.logo{font-size:48px;font-weight:800;letter-spacing:-.12em;text-decoration:none;color:#273023}.logo span{color:#829c5f}.eyebrow{font-size:10px;letter-spacing:.18em;margin:42px 0 13px;color:#738066;font-weight:800}h1{font-size:clamp(36px,8vw,53px);line-height:1.06;letter-spacing:-.06em;font-weight:600;margin:0}.sub{font-size:13px;color:#879083;line-height:1.6;margin:15px 0 28px}label{display:block;font-size:10px;font-weight:800;letter-spacing:.12em;margin:18px 0 9px}input{width:100%;min-height:49px;border:1px solid #d7ddd1;padding:12px;background:#fafbf9;font-size:16px;border-radius:3px}#code{font-size:26px;letter-spacing:.25em;text-align:center;font-variant-numeric:tabular-nums}button{width:100%;min-height:52px;margin-top:28px;border:0;border-radius:3px;background:#253220;color:white;letter-spacing:.12em;font-weight:800;cursor:pointer}button:disabled{opacity:.6}.secondary{background:#e8eddf;color:#405738;margin-top:12px}.back{background:transparent;color:#687662;margin-top:3px;font-size:10px}.small{margin:24px 0 0;font-size:11px;color:#92988c;line-height:1.6}.error{color:#a03226}.helper{font-size:11px;line-height:1.45;color:#828a7d;margin:9px 0 0}.toemail{font-size:13px;font-weight:700;color:#4b6542;overflow-wrap:anywhere}input:focus-visible,button:focus-visible{outline:3px solid #8ca867;outline-offset:2px}
</style>