const fs = require('node:fs');
const puppeteer = require('puppeteer-core');
const AppError = require('../../shared/errors/app.error');

function executable() {
    return [process.env.BGPRO_BROWSER_PATH,
        'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
        'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
        'C:/Program Files/Google/Chrome/Application/chrome.exe',
        '/usr/bin/chromium', '/usr/bin/google-chrome'].find(file => file && fs.existsSync(file));
}

let active = 0;
module.exports = async ({ html, width, margin, roll }) => {
    const executablePath = executable();
    if (!executablePath || active >= 2) throw new AppError('PDF_UNAVAILABLE');
    active++;
    let browser;
    try {
        browser = await puppeteer.launch({ executablePath, headless: true, pipe: true, timeout: 20000,
            args: ['--disable-background-networking', '--no-first-run'] });
        const page = await browser.newPage();
        await page.setJavaScriptEnabled(false);
        await page.setOfflineMode(true);
        await page.setContent(html, { waitUntil: 'load', timeout: 10000 });
        await page.emulateMediaType('print');
        if (roll) {
            const pixels = await page.evaluate(() => document.body.getBoundingClientRect().height);
            const height = Math.min(1000, Math.ceil(pixels * 25.4 / 96) + 2 * margin + 3);
            await page.addStyleTag({ content: '@page { size: ' + width + 'mm ' + height + 'mm }' });
        }
        return Buffer.from(await page.pdf({ preferCSSPageSize: true, printBackground: true, timeout: 20000 }));
    } catch {
        throw new AppError('PDF_UNAVAILABLE');
    } finally {
        if (browser) await browser.close().catch(() => {});
        active--;
    }
};
