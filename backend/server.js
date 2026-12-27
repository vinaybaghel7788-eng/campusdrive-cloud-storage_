
const express = require("express");
const cors = require("cors");
const dotenv = require("dotenv");
const helmet = require("helmet");
const { rateLimit } = require("express-rate-limit");

dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;

// Middleware
app.use(helmet());

app.use(cors({
  origin: "http://localhost:5173"
}));

app.use(express.json());

app.use(rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100
}));

// File routes
const fileRoutes = require("./routes/fileRoutes");
app.use("/api/files", fileRoutes);

// Public share routes
const shareRoutes = require("./routes/shareRoutes");
app.use("/s", shareRoutes);

console.log("Share routes mounted successfully");

// Home route
app.get("/", (req, res) => {
  res.json({ message: "Welcome to CampusDrive API" });
});

// Health route
app.get("/health", (req, res) => {
  res.status(200).json({
    status: "OK",
    message: "CampusDrive API is running",
    timestamp: new Date().toISOString()
  });
});

// Start server LAST
app.listen(PORT, () => {
  console.log(`CampusDrive backend running on port ${PORT}`);
});
