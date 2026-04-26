const axios = require('axios');
const cheerio = require('cheerio');
const BaseScraper = require('./baseScraper');
const DataCleaner = require('../utils/dataCleaner');
const logger = require('../utils/logger');

class AmazonScraper extends BaseScraper {
  constructor() {
    super('amazon');
  }

  async scrapeProduct(url) {
    return await this.scrapeWithRetry(url, async (page) => {
      try {
        // Wait for product title using multiple selector fallbacks
        await page.waitForSelector('#productTitle, #title, h1 span, .product-title, #ebooksProductTitle', { timeout: 10000 });

        const data = await page.evaluate(() => {
          const titleElement = document.querySelector('#productTitle') ||
                               document.querySelector('#title') ||
                               document.querySelector('h1 span') ||
                               document.querySelector('.product-title') ||
                               document.querySelector('#ebooksProductTitle');
          const priceElement = document.querySelector('.a-price .a-offscreen') ||
                               document.querySelector('#priceblock_ourprice') ||
                               document.querySelector('#priceblock_dealprice') ||
                               document.querySelector('#priceblock_saleprice') ||
                               document.querySelector('.a-price-whole');

          const availabilityElement = document.querySelector('#availability') ||
                                    document.querySelector('#outOfStock');
          const imageElement = document.querySelector('#landingImage') || document.querySelector('#imgTagWrapperId img');
          const descriptionElement = document.querySelector('#feature-bullets') || document.querySelector('#productDescription');

          const title = titleElement ? titleElement.textContent.trim() : null;
          const price = priceElement ? priceElement.textContent.trim() : null;
          const availability = availabilityElement ?
            !availabilityElement.textContent.toLowerCase().includes('out of stock') : true;
          const image = imageElement ? imageElement.src || imageElement.getAttribute('data-old-hires') : null;
          const description = descriptionElement ? descriptionElement.textContent.trim() : null;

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
        throw new Error(`Failed to extract Amazon product data: ${error.message}`);
      }
    });
  }

  async scrapeSearchResults(query, maxProducts = 5) {
    const searchUrl = `https://www.amazon.in/s?k=${encodeURIComponent(query)}`;
    const results = [];

    try {
      const response = await axios.get(searchUrl, {
        headers: this.getRequestHeaders(),
        timeout: 30000
      });

      const $ = cheerio.load(response.data);
      const selectors = [
        'div.s-result-item[data-asin][data-component-type="s-search-result"]',
        'div.s-result-item[data-asin]',
        'div[data-asin][data-component-type="s-search-result"]',
        'div[data-asin]'
      ];

      let items = [];
      for (const selector of selectors) {
        items = $(selector).toArray();
        if (items.length) break;
      }

      for (const item of items) {
        if (results.length >= maxProducts) break;

        const linkTag = $(item).find('a.a-link-normal.s-no-outline, h2 a.a-link-normal, a.a-link-normal[href*="/dp/"]').first();
        let href = linkTag.attr('href');
        if (!href) continue;

        if (!href.startsWith('http')) {
          href = 'https://www.amazon.in' + href.split('?')[0];
        }

        const title = $(item).find('h2 span.a-size-medium, h2 span.a-size-base-plus, span.a-size-medium.a-color-base.a-text-normal, span.a-size-base-plus.a-color-base.a-text-normal').first().text().trim() ||
          $(item).find('h2 a span').first().text().trim();
        const priceText = $(item).find('.a-price .a-offscreen').first().text().trim() || $(item).find('.a-price-whole').first().text().trim();
        const image = $(item).find('img.s-image').attr('src') || $(item).find('img').attr('data-src') || $(item).find('img').attr('srcset');

        if (!title || !href) continue;

        results.push({
          title,
          link: href,
          image,
          price: DataCleaner.cleanPrice(priceText),
          source: this.siteName
        });
      }
    } catch (error) {
      logger.error('Amazon search scrape failed', { query, error: error.message });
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
          await page.waitForSelector('.s-result-item, [data-asin], .s-card-container', { timeout: 15000 });

          const productUrls = await page.evaluate(() => {
            // Try multiple selectors for product items
            const selectors = [
              '.s-result-item[data-asin]',
              '[data-asin]',
              '.s-card-container[data-asin]',
              '.a-section[data-asin]'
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
                  'h2 a.a-link-normal',
                  'h2 a',
                  '.a-link-normal[href*="/dp/"]',
                  'a[href*="/dp/"]'
                ];

                for (const linkSel of linkSelectors) {
                  const link = item.querySelector(linkSel);
                  if (link) {
                    const href = link.getAttribute('href');
                    if (href && href.includes('/dp/')) {
                      return href.startsWith('http') ? href : 'https://www.amazon.in' + href;
                    }
                  }
                }
                return null;
              })
              .filter(url => url);
          });

          return productUrls;
        } catch (error) {
          console.log('Amazon category scraping error:', error.message);
          return []; // Return empty array instead of throwing
        }
      });

      if (pageProducts && pageProducts.length > 0) {
        console.log(`Found ${pageProducts.length} product URLs on Amazon page ${page}`);
        const scrapedProducts = await this.scrapeMultipleProducts(pageProducts);
        products.push(...scrapedProducts);
      } else {
        console.log(`No product URLs found on Amazon page ${page}`);
      }

      if (page < maxPages) {
        await this.delay(this.delayBetweenRequests * 2);
      }
    }

    return products;
  }
}

module.exports = AmazonScraper;