// Load environment variables from the .env file into process.env
require('dotenv').config();

const app = require('./app');

// Use PORT from .env (Render injects PORT automatically), or default to 3000
const PORT = process.env.PORT || 3000;
const HOST = '0.0.0.0';

// Bind to 0.0.0.0 for cloud hosting compatibility (Render)
app.listen(PORT, HOST, () => {
  console.log(`Server is running on http://${HOST}:${PORT}`);
});
