(function () {
    if (location.protocol !== 'file:') return;
    var css = document.createElement('style');
    css.textContent = '#file-guard{position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;background:#08090f;padding:24px;font-family:"Microsoft YaHei",system-ui,sans-serif}#file-guard .fg-box{max-width:520px;padding:34px 36px;border-radius:16px;border:1px solid rgba(240,200,130,.28);background:rgba(22,16,10,.92);box-shadow:0 0 80px rgba(240,180,90,.1)}#file-guard .fg-tag{display:inline-block;font-size:11px;letter-spacing:2px;color:#e0b571;border:1px solid rgba(224,181,113,.4);border-radius:999px;padding:4px 10px;margin-bottom:16px}#file-guard h2{margin:0 0 14px;font-size:22px;font-weight:400;letter-spacing:2px;color:#f3e6cd}#file-guard p,#file-guard ol{margin:0 0 16px;font-size:14px;line-height:1.95;color:#b8ae9b}#file-guard b{color:#e8d9bd}#file-guard code{font-family:Consolas,monospace;font-size:13px;color:#f0c063;background:rgba(240,192,99,.1);padding:2px 6px;border-radius:4px}';
    var d = document.createElement('div');
    d.id = 'file-guard';
    d.innerHTML = '<div class="fg-box"><div class="fg-tag">请通过网址访问</div><h2>这个页面不能直接双击打开</h2><p>浏览器出于安全限制，不允许从磁盘直接打开本地网页（<code>file://</code>）加载 3D 模块与摄像头。<b>页面本身没有损坏。</b></p><ol><li><b>已发布网站：</b>通过网站链接进入</li><li><b>本机测试：</b>运行 <code>python3 -m http.server 8777</code> 后访问 <code>http://127.0.0.1:8777</code></li></ol></div>';
    document.body.append(css, d);
})();
