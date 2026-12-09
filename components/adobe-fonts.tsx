/**
 * Adobe Fonts（Typekit）ローダー
 * kit: luw3gvs — Ryo Gothic PlusN（りょうゴシック PlusN）w200/400/500/700/800/900
 * 各ルートレイアウトの<body>先頭に置く（本文パース前に実行され、FOUCはkit側の
 * wf-loading/wf-activeクラス機構で制御される）
 */
const TYPEKIT_SNIPPET = `(function(d){var config={kitId:'luw3gvs',scriptTimeout:3000,async:true},h=d.documentElement,t=setTimeout(function(){h.className=h.className.replace(/\\bwf-loading\\b/g,"")+" wf-inactive";},config.scriptTimeout),tk=d.createElement("script"),f=false,s=d.getElementsByTagName("script")[0],a;h.className+=" wf-loading";tk.src='https://use.typekit.net/'+config.kitId+'.js';tk.async=true;tk.onload=tk.onreadystatechange=function(){a=this.readyState;if(f||a&&a!="complete"&&a!="loaded")return;f=true;clearTimeout(t);try{Typekit.load(config)}catch(e){}};s.parentNode.insertBefore(tk,s)})(document);`;

export function AdobeFonts() {
  return <script dangerouslySetInnerHTML={{ __html: TYPEKIT_SNIPPET }} />;
}
