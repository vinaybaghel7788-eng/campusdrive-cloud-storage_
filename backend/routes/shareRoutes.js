
const express = require("express");
const { createClient } = require("@supabase/supabase-js");

const router = express.Router();

const BUCKET = "campusdrive-files";

// Backend-only Supabase admin client
const adminSupabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

// Diagnostic: check environment configuration
console.log("Share service configuration:", {
  hasSupabaseUrl: Boolean(process.env.SUPABASE_URL),
  hasSecretKey: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY),
});

// GET /s/:token
router.get("/:token", async (req, res) => {
  console.log("PUBLIC SHARE ROUTE HIT");

  try {
    const { token } = req.params;

    if (!token || !/^[a-f0-9]{64}$/i.test(token)) {
      return res.status(404).json({
        error: "Invalid share link."
      });
    }

    // Look up share token
    const { data, error } = await adminSupabase.rpc(
      "get_share_details",
      { p_token: token }
    );

    if (error) {
  console.error("Share lookup error details:", {
    message: error.message,
    code: error.code,
    details: error.details,
    hint: error.hint
  });

  return res.status(500).json({
    error: "Unable to validate share link."
  });
}

    if (!data || data.length === 0) {
      return res.status(404).json({
        error: "Share link not found."
      });
    }

    const share = data[0];

    if (share.revoked_at) {
      return res.status(403).json({
        error: "This share link has been revoked."
      });
    }

    if (new Date(share.expires_at).getTime() <= Date.now()) {
      return res.status(410).json({
        error: "This share link has expired."
      });
    }

    if (!share.storage_path || !share.file_name) {
      return res.status(404).json({
        error: "Shared file is unavailable."
      });
    }

    // Generate a temporary download URL
    const { data: signedData, error: signedError } =
      await adminSupabase.storage
        .from(BUCKET)
        .createSignedUrl(share.storage_path, 60, {
          download: share.file_name
        });

    if (signedError || !signedData?.signedUrl) {
      console.error("Signed URL error details:", {
        message: signedError.message,
        code: signedError.code,
        details: signedError.details,
        hint: signedError.hint
      });

      return res.status(404).json({
        error: "Shared file could not be downloaded."
      });
    }

    return res.redirect(302, signedData.signedUrl);

  } catch (error) {
    console.error("Public share error details:", {
      message: error.message,
      code: error.code,
      details: error.details,
      hint: error.hint
    });

    return res.status(500).json({
      error: "Share download failed."
    });
  }
});

module.exports = router;
