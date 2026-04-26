const mongoose = require('mongoose');

const productSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    trim: true
  },
  price: {
    type: Number,
    required: true,
    min: 0
  },
  availability: {
    type: Boolean,
    default: true
  },
  source: {
    type: String,
    required: true,
    enum: ['amazon', 'flipkart'] // Add more sites as needed
  },
  url: {
    type: String,
    required: true
  },
  image: {
    type: String,
    default: null
  },
  description: {
    type: String,
    default: null
  },
  timestamp: {
    type: Date,
    default: Date.now
  }
});

// Compound index to prevent duplicates based on name and source
// Data Deduplication Logic: Ensures no duplicate products from same source
// Uses MongoDB compound index for efficient duplicate prevention
productSchema.index({ name: 1, source: 1 }, { unique: true });

module.exports = mongoose.model('Product', productSchema);