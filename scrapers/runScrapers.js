const ScraperRunner = require('./scrapers/scraperRunner');
const logger = require('./utils/logger');

async function runScrapers() {
  const scraperRunner = new ScraperRunner();

  try {
    logger.info('Initializing scrapers...');
    await scraperRunner.init();

    logger.info('Starting scraping process...');
    const products = await scraperRunner.scrapeAllSites();

    logger.info(`Scraping completed successfully. ${products.length} products scraped and saved.`);

  } catch (error) {
    logger.error('Scraping failed', { error: error.message });
    process.exit(1);
  } finally {
    await scraperRunner.close();
    logger.info('Scrapers closed.');
  }
}

// Run if called directly
if (require.main === module) {
  runScrapers();
}

module.exports = runScrapers;