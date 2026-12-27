
const { createClient } = require("@supabase/supabase-js");

const authenticateUser = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;

    // Check whether the Authorization header exists
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        error: "Authentication token required"
      });
    }

    // Extract and validate the token
    const token = authHeader.slice(7).trim();

    if (!token) {
      return res.status(401).json({
        error: "Authentication token required"
      });
    }

    // Check Supabase configuration
    if (
      !process.env.SUPABASE_URL ||
      !process.env.SUPABASE_PUBLISHABLE_KEY
    ) {
      console.error("Supabase environment variables are missing");

      return res.status(500).json({
        error: "Server authentication configuration error"
      });
    }

    // Create a user-scoped Supabase client
    const supabase = createClient(
      process.env.SUPABASE_URL,
      process.env.SUPABASE_PUBLISHABLE_KEY,
      {
        global: {
          headers: {
            Authorization: `Bearer ${token}`
          }
        }
      }
    );

    // Verify the token with Supabase Auth
    const { data, error } = await supabase.auth.getUser(token);

    if (error || !data?.user) {
      console.error(
        "Token validation failed:",
        error?.message || "User not found"
      );

      return res.status(401).json({
        error: "Invalid or expired token"
      });
    }

    // Attach authenticated user and Supabase client
    req.user = data.user;
    req.supabase = supabase;

    return next();

  } catch (error) {
    console.error("Authentication error:", error.message);

    return res.status(500).json({
      error: "Authentication service error"
    });
  }
};

module.exports = authenticateUser;
