
const express = require("express");
const crypto = require("crypto");
const { createClient } = require("@supabase/supabase-js");

const upload = require("../middleware/uploadMiddleware");
const authenticateUser = require("../middleware/authMiddleware");
const { uploadFile, deleteFile } = require("../services/storageService");

const router = express.Router();

const adminSupabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

// ======================================
// ACTIVITY LOG HELPER
// ======================================

async function logActivity(supabase, details) {
  const { error } = await supabase
    .from("activity_logs")
    .insert({
      tenant_id: details.tenant_id,
      user_id: details.user_id,
      file_id: details.file_id || null,
      action: details.action,
      file_name: details.file_name || null
    });

  if (error) {
    console.error("Activity logging failed:", error.message);
  }
}

// ======================================
// UPLOAD FILE
// ======================================

router.post(
  "/upload",
  authenticateUser,
  upload.single("file"),
  async (req, res) => {
    let uploadedPath = null;

    try {
      const { tenant_id } = req.body;
      const file = req.file;

      if (!file || !tenant_id) {
        return res.status(400).json({
          error: "File and tenant_id are required"
        });
      }

      const { data: membership, error: memberError } =
        await req.supabase
          .from("memberships")
          .select("id")
          .eq("tenant_id", tenant_id)
          .eq("user_id", req.user.id)
          .maybeSingle();

      if (memberError || !membership) {
        return res.status(403).json({
          error: "Tenant membership required"
        });
      }

      const fileId = crypto.randomUUID();

      const safeName = file.originalname.replace(
        /[^a-zA-Z0-9._-]/g,
        "_"
      );

      const filePath = `${tenant_id}/${fileId}-${safeName}`;

      const uploaded = await uploadFile(
        req.supabase,
        file,
        filePath
      );

      uploadedPath = uploaded.path;

      const { data: registeredId, error: registerError } =
        await req.supabase.rpc("register_uploaded_file", {
          p_tenant_id: tenant_id,
          p_name: safeName,
          p_mime_type: file.mimetype,
          p_size_bytes: file.size,
          p_storage_path: uploadedPath
        });

      if (registerError) {
        throw registerError;
      }

      await logActivity(req.supabase, {
        tenant_id,
        user_id: req.user.id,
        file_id: registeredId,
        action: "upload",
        file_name: safeName
      });

      return res.status(201).json({
        message: "File uploaded successfully",
        file_id: registeredId,
        file_name: safeName,
        size_bytes: file.size,
        version: 1
      });

    } catch (error) {
      console.error("Upload error:", error.message);

      if (uploadedPath) {
        try {
          await deleteFile(req.supabase, uploadedPath);
        } catch (cleanupError) {
          console.error("Storage cleanup failed:", cleanupError.message);
        }
      }

      return res.status(500).json({
        error: error.message || "File upload failed"
      });
    }
  }
);

// ======================================
// CREATE SHARE LINK
// ======================================

router.post(
  "/:id/share",
  authenticateUser,
  async (req, res) => {
    try {
      const fileId = req.params.id;

      const { data: file, error: fileError } =
        await req.supabase
          .from("files")
          .select("id, tenant_id, name, storage_path")
          .eq("id", fileId)
          .maybeSingle();

      if (fileError || !file) {
        return res.status(404).json({
          error: "File not found"
        });
      }

      const { data: membership, error: memberError } =
        await req.supabase
          .from("memberships")
          .select("id")
          .eq("tenant_id", file.tenant_id)
          .eq("user_id", req.user.id)
          .maybeSingle();

      if (memberError || !membership) {
        return res.status(403).json({
          error: "Tenant membership required"
        });
      }

      const { data: share, error: shareError } =
        await req.supabase
          .from("file_shares")
          .insert({
            file_id: file.id,
            tenant_id: file.tenant_id,
            storage_path: file.storage_path,
            file_name: file.name,
            created_by: req.user.id
          })
          .select("id, token, expires_at")
          .single();

      if (shareError) {
        throw shareError;
      }

      await logActivity(req.supabase, {
        tenant_id: file.tenant_id,
        user_id: req.user.id,
        file_id: file.id,
        action: "share",
        file_name: file.name
      });

      const baseUrl = (
        process.env.BACKEND_PUBLIC_URL ||
        `${req.protocol}://${req.get("host")}`
      ).replace(/\/$/, "");

      const shareUrl = `${baseUrl}/s/${share.token}`;

      return res.status(201).json({
        message: "Share link created successfully",
        share_id: share.id,
        share_url: shareUrl,
        expires_at: share.expires_at,
        expires_in_minutes: 10
      });

    } catch (error) {
      console.error("Share creation error:", error.message);

      return res.status(500).json({
        error: error.message || "Could not create share link"
      });
    }
  }
);

// ======================================
// REVOKE SHARE LINK
// ======================================

router.post(
  "/:id/share/:shareId/revoke",
  authenticateUser,
  async (req, res) => {
    try {
      const { id: fileId, shareId } = req.params;

      const { data: share, error: shareError } =
        await adminSupabase
          .from("file_shares")
          .select("id, file_id, tenant_id, created_by, revoked_at")
          .eq("id", shareId)
          .eq("file_id", fileId)
          .maybeSingle();

      if (shareError) {
        throw shareError;
      }

      if (!share) {
        return res.status(404).json({
          error: "Share link not found."
        });
      }

      const { data: membership, error: memberError } =
        await req.supabase
          .from("memberships")
          .select("role")
          .eq("tenant_id", share.tenant_id)
          .eq("user_id", req.user.id)
          .maybeSingle();

      if (memberError || !membership) {
        return res.status(403).json({
          error: "Workspace membership required."
        });
      }

      const isCreator = share.created_by === req.user.id;
      const isAdmin = ["owner", "admin"].includes(membership.role);

      if (!isCreator && !isAdmin) {
        return res.status(403).json({
          error: "You are not allowed to revoke this share link."
        });
      }

      if (share.revoked_at) {
        return res.status(200).json({
          message: "Share link is already revoked.",
          revoked: true
        });
      }

      const { error: updateError } = await adminSupabase
        .from("file_shares")
        .update({
          revoked_at: new Date().toISOString()
        })
        .eq("id", shareId);

      if (updateError) {
        throw updateError;
      }

      await logActivity(req.supabase, {
        tenant_id: share.tenant_id,
        user_id: req.user.id,
        file_id: share.file_id,
        action: "revoke_share",
        file_name: null
      });

      return res.status(200).json({
        message: "Share link revoked successfully.",
        revoked: true
      });

    } catch (error) {
      console.error("Share revocation error:", error);

      return res.status(500).json({
        error: error.message || "Could not revoke share link."
      });
    }
  }
);

module.exports = router;
