require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const cron = require('node-cron');
const cors = require('cors');

const productRoutes = require('./routes/products');
const ScraperRunner = require('./scrapers/scraperRunner');
const logger = require('./utils/logger');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Serve static files from public directory
app.use(express.static('public'));

// Routes
app.use('/api', productRoutes);

// Serve the main UI
app.get('/', (req, res) => {
  res.sendFile(__dirname + '/public/index.html');
});

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'OK', timestamp: new Date().toISOString() });
});

// Connect to MongoDB
mongoose.connect(process.env.MONGODB_URI, {
  useNewUrlParser: true,
  useUnifiedTopology: true,
})
.then(() => {
  logger.info('Connected to MongoDB');
})
.catch((error) => {
  logger.error('MongoDB connection error', { error: error.message });
  process.exit(1);
});

// Scheduled scraping every hour
cron.schedule('0 * * * *', async () => {
  logger.info('Starting scheduled scraping');

  const scraperRunner = new ScraperRunner();
  try {
    await scraperRunner.init();
    const products = await scraperRunner.scrapeAllSites();
    logger.info(`Scheduled scraping completed. ${products.length} products scraped.`);
  } catch (error) {
    logger.error('Scheduled scraping failed', { error: error.message });
  } finally {
    await scraperRunner.close();
  }
});

// Error handling middleware
app.use((error, req, res, next) => {
  logger.error('Unhandled error', { error: error.message, stack: error.stack });
  res.status(500).json({ error: 'Internal server error' });
});

// 404 handler
app.use((req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

// Start server
app.listen(PORT, () => {
  logger.info(`Server running on port ${PORT}`);
});

// Graceful shutdown
process.on('SIGINT', async () => {
  logger.info('Shutting down server...');
  await mongoose.connection.close();
  process.exit(0);
});

process.on('SIGTERM', async () => {
  logger.info('Shutting down server...');
  await mongoose.connection.close();
  process.exit(0);
});

module.exports = app;