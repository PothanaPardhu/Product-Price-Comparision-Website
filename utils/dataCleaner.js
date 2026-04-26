const logger = require('./logger');

class DataCleaner {
  static cleanPrice(priceString) {
    if (!priceString) return null;

    // Remove currency symbols, commas, and extra spaces
    let cleaned = priceString.replace(/[₹$€£,]/g, '').trim();

    // Extract numeric value (handle formats like "1,234.56" or "₹1,234")
    const match = cleaned.match(/[\d,]+\.?\d*/);
    if (!match) return null;

    cleaned = match[0].replace(/,/g, '');
    const price = parseFloat(cleaned);

    return isNaN(price) ? null : price;
  }

  static normalizeProductName(name) {
    if (!name) return '';

    return name
      .trim()
      .replace(/\s+/g, ' ') // Multiple spaces to single
      .replace(/[^\w\s-]/g, '') // Remove special chars except hyphen
      .toLowerCase();
  }

  static validateProductData(data) {
    const { name, price, availability, source, url } = data;

    if (!name || !source || !url) {
      logger.warn('Missing required fields in product data', { data });
      return false;
    }

    if (price === null || price === undefined || price < 0) {
      logger.warn('Invalid price in product data', { price, data });
      return false;
    }

    return true;
  }
}

module.exports = DataCleaner;