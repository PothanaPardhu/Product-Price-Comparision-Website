const express = require('express');
const fs = require('fs');
const path = require('path');
const Product = require('../models/Product');
const ScraperRunner = require('../scrapers/scraperRunner');
const logger = require('../utils/logger');

const router = express.Router();

// GET /products - return all products
router.get('/products', async (req, res) => {
  try {
    const { page = 1, limit = 20, source, minPrice, maxPrice, search } = req.query;

    const query = {};

    if (source) query.source = source;
    if (minPrice || maxPrice) {
      query.price = {};
      if (minPrice) query.price.$gte = parseFloat(minPrice);
      if (maxPrice) query.price.$lte = parseFloat(maxPrice);
    }
    if (search) {
      query.name = { $regex: search, $options: 'i' };
    }

    const products = await Product.find(query)
      .sort({ timestamp: -1 })
      .limit(limit * 1)
      .skip((page - 1) * limit)
      .exec();

    const count = await Product.countDocuments(query);

    res.json({
      products,
      totalPages: Math.ceil(count / limit),
      currentPage: page,
      totalProducts: count
    });

  } catch (error) {
    logger.error('Error fetching products', { error: error.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

// GET /compare?name= - return lowest price product
router.get('/compare', async (req, res) => {
  try {
    const { name } = req.query;

    if (!name) {
      return res.status(400).json({ error: 'Product name is required' });
    }

    const products = await Product.find({
      name: { $regex: name, $options: 'i' }
    }).sort({ price: 1 }); // Sort by price ascending

    if (products.length === 0) {
      return res.status(404).json({ error: 'No products found matching the name' });
    }

    const lowestPriceProduct = products[0];

    res.json({
      lowestPriceProduct,
      allMatchingProducts: products,
      priceRange: {
        lowest: products[0].price,
        highest: products[products.length - 1].price
      }
    });

  } catch (error) {
    logger.error('Error comparing products', { error: error.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

// GET /source/:site - filter by website
router.get('/source/:site', async (req, res) => {
  try {
    const { site } = req.params;
    const { page = 1, limit = 20 } = req.query;

    const validSites = ['amazon', 'flipkart'];
    if (!validSites.includes(site)) {
      return res.status(400).json({ error: 'Invalid site. Must be amazon or flipkart' });
    }

    const products = await Product.find({ source: site })
      .sort({ timestamp: -1 })
      .limit(limit * 1)
      .skip((page - 1) * limit)
      .exec();

    const count = await Product.countDocuments({ source: site });

    res.json({
      products,
      totalPages: Math.ceil(count / limit),
      currentPage: page,
      totalProducts: count,
      source: site
    });

  } catch (error) {
    logger.error('Error fetching products by source', { error: error.message, site: req.params.site });
    res.status(500).json({ error: 'Internal server error' });
  }
});

const logDir = path.join(__dirname, '../logs');
const readLogFile = async (fileName, limit = 50) => {
  const filePath = path.join(logDir, fileName);
  const data = await fs.promises.readFile(filePath, 'utf-8');
  const lines = data.trim().split(/\r?\n/).filter(Boolean);
  const lastLines = lines.slice(-limit);
  return lastLines.map((line) => {
    try {
      return JSON.parse(line);
    } catch (error) {
      return { raw: line };
    }
  });
};

router.get('/errors', async (req, res) => {
  try {
    const limit = parseInt(req.query.limit, 10) || 50;
    const errors = await readLogFile('error.log', limit);
    res.json({ count: errors.length, errors });
  } catch (error) {
    logger.error('Error reading error log', { error: error.message });
    res.status(500).json({ error: 'Unable to read error log' });
  }
});

router.get('/logs', async (req, res) => {
  try {
    const limit = parseInt(req.query.limit, 10) || 200;
    const logs = await readLogFile('combined.log', limit);
    res.json({ count: logs.length, logs });
  } catch (error) {
    logger.error('Error reading combined log', { error: error.message });
    res.status(500).json({ error: 'Unable to read combined log' });
  }
});

// POST /scrape/search - scrape product search results from Amazon and Flipkart
router.post('/scrape/search', async (req, res) => {
  try {
    const { query } = req.body;

    if (!query) {
      return res.status(400).json({ error: 'Search query is required' });
    }

    const scraperRunner = new ScraperRunner();
    await scraperRunner.init();

    try {
      const products = await scraperRunner.scrapeQuery(query, { maxPerSite: 5 });
      if (!products || products.length === 0) {
        return res.status(404).json({ error: 'No products found for this query' });
      }

      const sorted = products.sort((a, b) => a.price - b.price);
      res.json({
        products: sorted,
        lowestPriceProduct: sorted[0],
        allMatchingProducts: sorted,
        query
      });
    } finally {
      await scraperRunner.close();
    }

  } catch (error) {
    logger.error('Error scraping search query', { error: error.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

// POST /scrape/single - scrape a single product
router.post('/scrape/single', async (req, res) => {
  try {
    const { url, site } = req.body;

    if (!url || !site) {
      return res.status(400).json({ error: 'URL and site are required' });
    }

    const validSites = ['amazon', 'flipkart'];
    if (!validSites.includes(site)) {
      return res.status(400).json({ error: 'Invalid site. Must be amazon or flipkart' });
    }

    const scraperRunner = new ScraperRunner();
    await scraperRunner.init();

    try {
      const product = await scraperRunner.scrapeSingleProduct(site, url);
      res.json({ product });
    } finally {
      await scraperRunner.close();
    }

  } catch (error) {
    logger.error('Error scraping single product', { error: error.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

// POST /scrape/all - trigger full scraping
router.post('/scrape/all', async (req, res) => {
  try {
    const scraperRunner = new ScraperRunner();
    await scraperRunner.init();

    // Run scraping in background
    scraperRunner.scrapeAllSites().then(async (products) => {
      await scraperRunner.close();
      logger.info(`Background scraping completed. ${products.length} products scraped.`);
    }).catch(async (error) => {
      await scraperRunner.close();
      logger.error('Background scraping failed', { error: error.message });
    });

    res.json({ message: 'Scraping started in background' });

  } catch (error) {
    logger.error('Error starting scraping', { error: error.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

module.exports = router;