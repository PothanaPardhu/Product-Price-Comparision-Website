const puppeteer = require('puppeteer');
const BaseScraper = require('./baseScraper');
const DataCleaner = require('../utils/dataCleaner');
const logger = require('../utils/logger');

class FlipkartScraper extends BaseScraper {
  constructor() {
    super('flipkart');
  }

  async scrapeProduct(url) {
    return await this.scrapeWithRetry(url, async (page) => {
      try {
        // Wait for product title
        await page.waitForSelector('h1._1ruvv2, h1[data-pid], .B_NuCI', { timeout: 10000 });

        const data = await page.evaluate(() => {
          const titleElement = document.querySelector('h1._1ruvv2') ||
                                document.querySelector('h1[data-pid]') ||
                                document.querySelector('.B_NuCI');
          const priceElement = document.querySelector('._30jeq3') ||
                               document.querySelector('._16Jk6d');

          const availabilityElement = document.querySelector('._16FRp0') ||
                                      document.querySelector('.OYP50U');
          const imageElement = document.querySelector('img._396cs4') ||
                               document.querySelector('img._2r_T1I') ||
                               document.querySelector('img._257Img');
          const descriptionElement = document.querySelector('div._1mXcCf.RmoJUa') ||
                                     document.querySelector('div._2418kt');

          const title = titleElement?.textContent?.trim() || null;
          const price = priceElement?.textContent?.trim() || null;
          const availability = availabilityElement ?
            !availabilityElement.textContent.toLowerCase().includes('out of stock') : true;
          const image = imageElement ? imageElement.src || imageElement.getAttribute('data-src') : null;
          const description = descriptionElement?.textContent?.trim() || null;

          return { title, price, availability, image, description };
        });

        if (!data.title) return null;

        const cleanedPrice = DataCleaner.cleanPrice(data.price);
        const normalizedName = DataCleaner.normalizeProductName(data.title);

        return {
          name: normalizedName,
          price: cleanedPrice,
          availability: data.availability,
          source: this.siteName,
          url: url,
          image: data.image,
          description: data.description
        };

      } catch (error) {
        throw new Error(`Failed to extract Flipkart product data: ${error.message}`);
      }
    });
  }

  async scrapeSearchResults(query, maxProducts = 5) {
    const searchUrl = `https://www.flipkart.com/search?q=${encodeURIComponent(query)}`;
    const results = [];
    let browser;

    try {
      browser = await puppeteer.launch({
        headless: false,
        args: ['--no-sandbox', '--disable-setuid-sandbox']
      });

      const page = await browser.newPage();
      await page.setUserAgent(this.getRequestHeaders()['User-Agent']);
      await page.setExtraHTTPHeaders({
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        'DNT': '1',
        'Connection': 'keep-alive',
        'Upgrade-Insecure-Requests': '1'
      });

      await page.goto(searchUrl, { waitUntil: 'networkidle2', timeout: 60000 });
      await this.delay(2000);

      // Close the login modal if it appears
      try {
        await page.click('button._2KpZ6l._2doB4z', { timeout: 5000 });
        await this.delay(1000);
      } catch (error) {
        // ignore if modal not present
      }

      await page.waitForSelector('a._1fQZEK, a.IRpwTa, a.s1Q9rs, div._2kHMtA', { timeout: 20000 });

      const items = await page.evaluate((maxProducts) => {
        const itemNodes = Array.from(document.querySelectorAll('a._1fQZEK, a.IRpwTa, a.s1Q9rs, div._2kHMtA'));
        const seen = new Set();

        return itemNodes
          .map(item => {
            const anchor = item.tagName === 'A' ? item : item.querySelector('a');
            const href = anchor?.href ? anchor.href.split('?')[0] : null;
            const title = item.querySelector('div._4rR01T')?.textContent?.trim() ||
                          item.querySelector('div._2B099V')?.textContent?.trim() ||
                          item.querySelector('a.s1Q9rs')?.textContent?.trim() ||
                          item.querySelector('div._3wU53n')?.textContent?.trim();
            const priceText = item.querySelector('div._30jeq3')?.textContent?.trim() ||
                              item.querySelector('div._25b18c')?.textContent?.trim();
            const image = item.querySelector('img')?.src || item.querySelector('img')?.getAttribute('data-src');

            return title && href ? { title, href, priceText, image } : null;
          })
          .filter(Boolean)
          .filter(item => {
            if (seen.has(item.href)) return false;
            seen.add(item.href);
            return true;
          })
          .slice(0, maxProducts);
      }, maxProducts);

      for (const item of items) {
        const link = item.href.startsWith('http') ? item.href : `https://www.flipkart.com${item.href}`;
        results.push({
          title: item.title,
          link,
          image: item.image,
          price: DataCleaner.cleanPrice(item.priceText),
          source: this.siteName
        });
      }
    } catch (error) {
      logger.error('Flipkart search scrape failed', { query, error: error.message });
    } finally {
      if (browser) {
        await browser.close();
      }
    }

    const detailedProducts = [];
    for (const item of results) {
      const productData = await this.scrapeProduct(item.link);
      if (productData) {
        productData.image = productData.image || item.image;
        if (!productData.price && item.price != null) {
          productData.price = item.price;
        }
        detailedProducts.push(productData);
      }
      await this.delay(this.delayBetweenRequests);
    }

    return detailedProducts;
  }

  async scrapeCategory(url, maxPages = 3) {
    const products = [];

    for (let page = 1; page <= maxPages; page++) {
      const pageUrl = page === 1 ? url : `${url}&page=${page}`;

      const pageProducts = await this.scrapeWithRetry(pageUrl, async (page) => {
        try {
          // Wait for search results to load - try multiple selectors
          await page.waitForSelector('._1fQZEK, ._4ddWXP, [data-id], ._2kHMtA', { timeout: 15000 });

          const productUrls = await page.evaluate(() => {
            // Try multiple selectors for product items
            const selectors = [
              '._1fQZEK',
              '._4ddWXP',
              '._2kHMtA',
              '[data-id]'
            ];

            let items = [];
            for (const selector of selectors) {
              items = document.querySelectorAll(selector);
              if (items.length > 0) break;
            }

            return Array.from(items)
              .slice(0, 5) // Limit to 5 products per page for testing
              .map(item => {
                // Try multiple link selectors
                const linkSelectors = [
                  'a._1fQZEK',
                  'a',
                  'a[href*="/p/"]'
                ];

                for (const linkSel of linkSelectors) {
                  const link = item.querySelector(linkSel) || (item.tagName === 'A' ? item : null);
                  if (link) {
                    const href = link.getAttribute('href');
                    if (href && (href.includes('/p/') || href.includes('/product/'))) {
                      return href.startsWith('http') ? href : 'https://www.flipkart.com' + href;
                    }
                  }
                }
                return null;
              })
              .filter(url => url);
          });

          return productUrls;
        } catch (error) {
          console.log('Flipkart category scraping error:', error.message);
          return []; // Return empty array instead of throwing
        }
      });

      if (pageProducts && pageProducts.length > 0) {
        console.log(`Found ${pageProducts.length} product URLs on Flipkart page ${page}`);
        const scrapedProducts = await this.scrapeMultipleProducts(pageProducts);
        products.push(...scrapedProducts);
      } else {
        console.log(`No product URLs found on Flipkart page ${page}`);
      }

      if (page < maxPages) {
        await this.delay(this.delayBetweenRequests * 2);
      }
    }

    return products;
  }
}

module.exports = FlipkartScraper;