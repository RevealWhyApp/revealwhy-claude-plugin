// The installed MCP client accepts only a masked PNG and a session signal.
// Keep the full viewport intact. Render a separate notice outside the site,
// in a fresh offline context that has no product scripts or cookies.
export async function labelIncompleteFrame(browser, png) {
  const ctx = await browser.newContext({offline:true,serviceWorkers:'block'});
  try {
    const page = await ctx.newPage();
    const encoded = await page.evaluate(async data => {
      const img = new Image();
      img.src = 'data:image/png;base64,' + data;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      const lines = ['RevealWhy · Read-only check', 'A background write was blocked.', 'Verify any affected result separately.'];
      canvas.height = img.height + 84;
      const c = canvas.getContext('2d');
      c.drawImage(img, 0, 0);
      c.fillStyle = '#fff2cd';
      c.fillRect(0,img.height,img.width,84);
      c.fillStyle = '#482d04';
      lines.forEach((s,i) => {
        c.font = (i ? '' : 'bold ') + '15px sans-serif';
        c.fillText(s,12,img.height+22+i*22,img.width-24);
      });
      return canvas.toDataURL().split(',')[1];
    }, png.toString('base64'));
    return Buffer.from(encoded,'base64');
  } finally { await ctx.close(); }
}
