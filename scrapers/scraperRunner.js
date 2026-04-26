const AmazonScraper = require('./amazonScraper');
const FlipkartScraper = require('./flipkartScraper');
const Product = require('../models/Product');
const logger = require('../utils/logger');
const DataCleaner = require('../utils/dataCleaner');

class ScraperRunner {
  constructor() {
    this.scrapers = {
      amazon: new AmazonScraper(),
      flipkart: new FlipkartScraper()
    };
  }

  async init() {
    for (const scraper of Object.values(this.scrapers)) {
      await scraper.init();
    }
    logger.info('All scrapers initialized');
  }

  async close() {
    for (const scraper of Object.values(this.scrapers)) {
      await scraper.close();
    }
    logger.info('All scrapers closed');
  }

  async saveProducts(products) {
    const savedProducts = [];

    for (const productData of products) {
      try {
        if (!DataCleaner.validateProductData(productData)) {
          continue;
        }

        // Use upsert to avoid duplicates
        const product = await Product.findOneAndUpdate(
          { name: productData.name, source: productData.source },
          {
            ...productData,
            timestamp: new Date()
          },
          {
            upsert: true,
            new: true,
            setDefaultsOnInsert: true
          }
        );

        savedProducts.push(product);
        logger.info('Product saved/updated', { name: product.name, source: product.source, price: product.price });

      } catch (error) {
        if (error.code === 11000) { // Duplicate key error - Data deduplication in action
          logger.warn('Duplicate product detected and skipped - deduplication working', { name: productData.name, source: productData.source });
        } else {
          logger.error('Error saving product to database', { error: error.message, productData });
        }
      }
    }

    return savedProducts;
  }

  async scrapeQuery(query, options = { maxPerSite: 5 }) {
    const allProducts = [];
    const results = {};

    for (const [site, scraper] of Object.entries(this.scrapers)) {
      try {
        logger.info(`Starting search scrape for ${site}`, { query });
        const products = await scraper.scrapeSearchResults(query, options.maxPerSite);

        if (products && products.length > 0) {
          const saved = await this.saveProducts(products);
          allProducts.push(...saved);
          results[site] = { success: true, count: saved.length };
          logger.info(`Search scrape found ${saved.length} products on ${site}`);
        } else {
          logger.warn(`Search scrape found no products on ${site}`, { query });
          results[site] = { success: false, count: 0, reason: 'no_data' };
        }
      } catch (error) {
        logger.error(`Search scraping failed for ${site}`, { query, error: error.message });
        results[site] = { success: false, count: 0, reason: 'error', error: error.message };
      }
    }

    if (!allProducts.length) {
      logger.error('No products found for search query on any site', { query, results });
    }

    return allProducts;
  }

  async scrapeAllSites() {
    const allProducts = [];
    const results = {};

    // Example URLs - replace with actual category URLs
    const urls = {
      amazon: 'https://www.amazon.in/s?k=electronics&ref=sr_pg_1', // More specific search
      flipkart: 'https://www.flipkart.com/search?q=electronics' // More specific search
    };

    for (const [site, url] of Object.entries(urls)) {
      try {
        logger.info(`Starting scrape for ${site}`, { url });

        const scraper = this.scrapers[site];
        const products = await scraper.scrapeCategory(url, 2); // Scrape 2 pages

        if (products && products.length > 0) {
          const saved = await this.saveProducts(products);
          allProducts.push(...saved);
          results[site] = { success: true, count: saved.length };
          logger.info(`Successfully scraped ${saved.length} products from ${site}`);
        } else {
          logger.warn(`No products scraped from ${site} - possible site changes or no data available`);
          results[site] = { success: false, count: 0, reason: 'no_data' };
        }
      } catch (error) {
        logger.error(`Scraping failed for ${site}`, { url, error: error.message });
        results[site] = { success: false, count: 0, reason: 'error', error: error.message };
        // Continue with other sites - partial failure handling
      }
    }

    // Fallback strategy: Even if some sites fail, return data from successful sites
    const successfulSites = Object.entries(results).filter(([_, result]) => result.success);
    if (successfulSites.length === 0) {
      logger.error('All scraping sites failed - no data collected');
    } else {
      logger.info(`Scraping completed with ${successfulSites.length}/${Object.keys(urls).length} sites successful`);
    }

    return allProducts;
  }

  async scrapeSingleProduct(site, url) {
    try {
      const scraper = this.scrapers[site];
      if (!scraper) {
        throw new Error(`Scraper for ${site} not found`);
      }

      const productData = await scraper.scrapeProduct(url);
      if (productData) {
        const saved = await this.saveProducts([productData]);
        return saved[0];
      }
      return null;
    } catch (error) {
      logger.error('Error scraping single product', { site, url, error: error.message });
      throw error;
    }
  }
}

module.exports = ScraperRunner;