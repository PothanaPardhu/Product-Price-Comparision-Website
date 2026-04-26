const puppeteer = require('puppeteer');
const logger = require('../utils/logger');
const DataCleaner = require('../utils/dataCleaner');

class BaseScraper {
  constructor(siteName) {
    this.siteName = siteName;
    this.browser = null;
    this.maxRetries = 3;
    this.delayBetweenRequests = 2000; // 2 seconds
  }

  async init() {
    this.browser = await puppeteer.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox']
    });
  }

  async close() {
    if (this.browser) {
      await this.browser.close();
    }
  }

  async delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  getRequestHeaders() {
    return {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9',
      'DNT': '1',
      'Connection': 'keep-alive',
      'Upgrade-Insecure-Requests': '1'
    };
  }

  async scrapeWithRetry(url, scrapeFunction) {
    let lastError;

    for (let attempt = 1; attempt <= this.maxRetries; attempt++) {
      try {
        logger.info(`Attempting to scrape ${this.siteName} (attempt ${attempt}/${this.maxRetries})`, { url });

        const page = await this.browser.newPage();

        // Rate limiting awareness: Set realistic headers to prevent blocking
        await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36');
        await page.setExtraHTTPHeaders({
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.5',
          'Accept-Encoding': 'gzip, deflate',
          'DNT': '1',
          'Connection': 'keep-alive',
          'Upgrade-Insecure-Requests': '1',
        });

        // Add random delay to simulate human behavior (1-3 seconds)
        const randomDelay = Math.floor(Math.random() * 2000) + 1000;
        await this.delay(randomDelay);

        await page.goto(url, { waitUntil: 'networkidle2', timeout: 30000 });

        const data = await scrapeFunction(page);

        await page.close();

        if (data) {
          logger.info(`Successfully scraped ${this.siteName}`, { url });
          return data;
        } else {
          logger.warn(`No data extracted from ${this.siteName} page`, { url });
        }

      } catch (error) {
        lastError = error;
        logger.error(`Scraping attempt ${attempt} failed for ${this.siteName}`, {
          url,
          error: error.message,
          attempt
        });

        if (attempt < this.maxRetries) {
          // Exponential backoff for retries
          const backoffDelay = this.delayBetweenRequests * Math.pow(2, attempt - 1);
          logger.info(`Retrying ${this.siteName} scrape in ${backoffDelay}ms`, { attempt: attempt + 1 });
          await this.delay(backoffDelay);
        }
      }
    }

    logger.error(`All scraping attempts failed for ${this.siteName}`, {
      url,
      error: lastError.message
    });
    return null;
  }

  async scrapeProduct(url) {
    throw new Error('scrapeProduct must be implemented by subclass');
  }

  async scrapeMultipleProducts(urls) {
    const results = [];

    for (const url of urls) {
      try {
        const data = await this.scrapeProduct(url);
        if (data) {
          results.push(data);
        }
        await this.delay(this.delayBetweenRequests);
      } catch (error) {
        logger.error(`Error scraping product from ${this.siteName}`, { url, error: error.message });
      }
    }

    return results;
  }
}

module.exports = BaseScraper;