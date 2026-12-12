<script lang="ts">
  import { enhance } from '$app/forms';
  let { form } = $props();
  let busy = $state(false);
</script>
<svelte:head><title>Sign in — Gen</title></svelte:head>
<main><section><a class="logo" href="/">g<span>.</span></a><p class="eyebrow">PRIVATE CREATIVE WORKSPACE</p><h1>Good to have<br/>you back.</h1><p class="sub">Your images, prompts and ideas. All in one place.</p>
<form method="POST" use:enhance={() => {busy=true;return async({update})=>{await update();busy=false;};}}>
<label for="email">EMAIL ADDRESS</label><input id="email" name="email" type="email" autocomplete="username" required maxlength="254" />
<label for="password">PASSWORD</label><input id="password" name="password" type="password" autocomplete="current-password" required/>
{#if form?.message}<p class="error" role="alert">{form.message}</p>{/if}
<button disabled={busy} type="submit">{busy?'SIGNING IN…':'SIGN IN →'}</button>
</form><p class="small">Invite-only accounts. Contact the studio administrator for access.</p></section></main>
<style>
:global(body){margin:0;background:#f4f2ed;color:#20261f;font-family:Inter,Arial,sans-serif}:global(*){box-sizing:border-box}
main{min-height:100dvh;display:grid;place-items:center;padding:18px}section{width:min(100%,440px);padding:clamp(24px,5vw,48px);background:#fff;border:1px solid #e1e4da}.logo{font-size:48px;font-weight:800;letter-spacing:-.12em;text-decoration:none;color:#273023}.logo span{color:#829c5f}.eyebrow{font-size:10px;letter-spacing:.18em;margin:42px 0 13px;color:#738066;font-weight:800}h1{font-size:clamp(36px,8vw,53px);line-height:1.06;letter-spacing:-.06em;font-weight:600;margin:0}.sub{font-size:13px;color:#879083;line-height:1.6;margin:15px 0 28px}label{display:block;font-size:10px;font-weight:800;letter-spacing:.12em;margin:18px 0 9px}input{width:100%;min-height:49px;border:1px solid #d7ddd1;padding:12px;background:#fafbf9;font-size:16px;border-radius:3px}button{width:100%;min-height:52px;margin-top:28px;border:0;border-radius:3px;background:#253220;color:white;letter-spacing:.12em;font-weight:800;cursor:pointer}button:disabled{opacity:.6}.small{margin:24px 0 0;font-size:11px;color:#92988c;line-height:1.6}.error{color:#a03226;font-size:12px}input:focus-visible,button:focus-visible{outline:3px solid #8ca867;outline-offset:2px}
</style>