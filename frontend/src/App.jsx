
import { useState, useEffect } from "react";
import supabase from "./supabase";

const BUCKET = "campusdrive-files";
const MAX_FILE_SIZE = 15 * 1024 * 1024;
const MAX_VERSIONS = 3;
const API_BASE_URL = "http://localhost:5000";

const ALLOWED_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
];

function App() {
  const [user, setUser] = useState(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const [workspaceName, setWorkspaceName] = useState("");
  const [workspaceSlug, setWorkspaceSlug] = useState("");
  const [inviteCode, setInviteCode] = useState("");

  const [workspaces, setWorkspaces] = useState([]);
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState("");
  const [files, setFiles] = useState([]);
  const [storageUsed, setStorageUsed] = useState(0);
  const [selectedFile, setSelectedFile] = useState(null);

  const [versionHistory, setVersionHistory] = useState({});
  const [expandedFileId, setExpandedFileId] = useState(null);

  // Share link states
  const [shareLinks, setShareLinks] = useState({});
  const [sharingFileId, setSharingFileId] = useState(null);
  const [revokingShareId, setRevokingShareId] = useState(null);

  const [loading, setLoading] = useState(false);
  const [loadingWorkspaces, setLoadingWorkspaces] = useState(false);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState("");

  // Authentication
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setUser(data.session?.user ?? null);
    });

    const { data: listener } = supabase.auth.onAuthStateChange(
      (_event, session) => {
        setUser(session?.user ?? null);
      }
    );

    return () => listener.subscription.unsubscribe();
  }, []);

  // Load workspaces
  const loadWorkspaces = async () => {
    if (!user) return;

    setLoadingWorkspaces(true);

    const { data: memberships, error: membershipError } =
      await supabase
        .from("memberships")
        .select("tenant_id, role")
        .eq("user_id", user.id);

    if (membershipError) {
      setMessage("Could not load memberships: " + membershipError.message);
      setLoadingWorkspaces(false);
      return;
    }

    if (!memberships || memberships.length === 0) {
      setWorkspaces([]);
      setSelectedWorkspaceId("");
      setLoadingWorkspaces(false);
      return;
    }

    const tenantIds = memberships.map((item) => item.tenant_id);

    const { data: tenants, error: tenantError } = await supabase
      .from("tenants")
      .select("id, name, slug")
      .in("id", tenantIds);

    if (tenantError) {
      setMessage("Could not load workspaces: " + tenantError.message);
      setLoadingWorkspaces(false);
      return;
    }

    const workspaceList = await Promise.all(
      (tenants || []).map(async (tenant) => {
        const membership = memberships.find(
          (item) => item.tenant_id === tenant.id
        );

        let workspaceInviteCode = null;

        if (membership?.role === "owner") {
          const { data: code, error: codeError } = await supabase.rpc(
            "get_tenant_invite_code",
            { p_tenant_id: tenant.id }
          );

          if (!codeError) workspaceInviteCode = code;
        }

        return {
          ...tenant,
          role: membership?.role || "member",
          inviteCode: workspaceInviteCode,
        };
      })
    );

    setWorkspaces(workspaceList);
    setLoadingWorkspaces(false);
  };

  useEffect(() => {
    if (user) {
      loadWorkspaces();
    } else {
      setWorkspaces([]);
      setFiles([]);
      setSelectedWorkspaceId("");
      setSelectedFile(null);
      setStorageUsed(0);
      setVersionHistory({});
      setExpandedFileId(null);
      setShareLinks({});
    }
  }, [user]);

  // Automatically select first workspace
  useEffect(() => {
    if (workspaces.length > 0) {
      const exists = workspaces.some(
        (workspace) => workspace.id === selectedWorkspaceId
      );

      if (!exists) {
        setSelectedWorkspaceId(workspaces[0].id);
      }
    } else {
      setSelectedWorkspaceId("");
    }
  }, [workspaces, selectedWorkspaceId]);

  // Load files
  const loadFiles = async (tenantId = selectedWorkspaceId) => {
    if (!tenantId) {
      setFiles([]);
      return;
    }

    setLoadingFiles(true);

    const { data, error } = await supabase
      .from("files")
      .select("*")
      .eq("tenant_id", tenantId)
      .order("created_at", { ascending: false });

    if (error) {
      setMessage("Could not load files: " + error.message);
    } else {
      setFiles(data || []);
    }

    setLoadingFiles(false);
  };

  // Load storage usage
  const loadStorageUsage = async (tenantId = selectedWorkspaceId) => {
    if (!tenantId) {
      setStorageUsed(0);
      return;
    }

    const { data, error } = await supabase.rpc(
      "get_tenant_storage_usage",
      { p_tenant_id: tenantId }
    );

    if (error) {
      setMessage("Could not load storage usage: " + error.message);
      return;
    }

    setStorageUsed(Number(data) || 0);
  };

  // Load version history
  const loadVersionHistory = async (fileId) => {
    const { data, error } = await supabase
      .from("file_versions")
      .select("*")
      .eq("file_id", fileId)
      .order("version_number", { ascending: false });

    if (error) {
      setMessage("Could not load version history: " + error.message);
      return;
    }

    setVersionHistory((previous) => ({
      ...previous,
      [fileId]: data || [],
    }));
  };
  // Delete versions older than latest three
  const pruneVersions = async (fileId) => {
    const { data: versions, error } = await supabase
      .from("file_versions")
      .select("*")
      .eq("file_id", fileId)
      .order("version_number", { ascending: false });

    if (error) throw error;

    const oldVersions = (versions || []).slice(MAX_VERSIONS);

    if (oldVersions.length === 0) return;

    const oldPaths = oldVersions.map((version) => version.storage_path);
    const oldIds = oldVersions.map((version) => version.id);

    const { error: removeError } = await supabase.storage
      .from(BUCKET)
      .remove(oldPaths);

    if (removeError) throw removeError;

    const { error: deleteError } = await supabase
      .from("file_versions")
      .delete()
      .in("id", oldIds);

    if (deleteError) throw deleteError;
  };

  // Refresh workspace information
  useEffect(() => {
    if (selectedWorkspaceId) {
      loadFiles(selectedWorkspaceId);
      loadStorageUsage(selectedWorkspaceId);
      setVersionHistory({});
      setExpandedFileId(null);
      setShareLinks({});
    } else {
      setFiles([]);
      setStorageUsed(0);
      setVersionHistory({});
      setShareLinks({});
    }
  }, [selectedWorkspaceId]);

  // Login
  const handleLogin = async (e) => {
    e.preventDefault();
    setLoading(true);
    setMessage("");

    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (error) {
      setMessage(error.message);
    } else {
      setUser(data.user);
      setMessage("Login successful!");
    }

    setLoading(false);
  };

  // Generate workspace slug
  const handleWorkspaceName = (value) => {
    setWorkspaceName(value);

    const slug = value
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");

    setWorkspaceSlug(slug);
  };

  // Create workspace
  const handleCreateWorkspace = async (e) => {
    e.preventDefault();
    setLoading(true);
    setMessage("");

    if (workspaceSlug.length < 3 || workspaceSlug.length > 50) {
      setMessage("Slug must be between 3 and 50 characters.");
      setLoading(false);
      return;
    }

    const { error } = await supabase.rpc("create_tenant", {
      p_name: workspaceName.trim(),
      p_slug: workspaceSlug,
    });

    if (error) {
      setMessage("Error: " + error.message);
    } else {
      setMessage("Workspace created successfully!");
      setWorkspaceName("");
      setWorkspaceSlug("");
      await loadWorkspaces();
    }

    setLoading(false);
  };

  // Join workspace
  const handleJoinWorkspace = async (e) => {
    e.preventDefault();

    const code = inviteCode.trim().toUpperCase();

    if (!code) {
      setMessage("Please enter an invite code.");
      return;
    }

    setLoading(true);
    setMessage("");

    const { error } = await supabase.rpc("join_tenant_by_invite_code", {
      p_invite_code: code,
    });

    if (error) {
      setMessage("Could not join workspace: " + error.message);
    } else {
      setMessage("Successfully joined workspace!");
      setInviteCode("");
      await loadWorkspaces();
    }

    setLoading(false);
  };

  // Copy invitation code
  const handleCopyInviteCode = async (code) => {
    try {
      await navigator.clipboard.writeText(code);
      setMessage("Invitation code copied successfully!");
    } catch {
      setMessage("Could not copy code. Please copy it manually.");
    }
  };

  // Create a 10-minute share link
  const handleCreateShareLink = async (file) => {
    setSharingFileId(file.id);
    setMessage("");

    try {
      const {
        data: { session },
        error: sessionError,
      } = await supabase.auth.getSession();

      if (sessionError || !session) {
        throw new Error("Please log in again.");
      }

      const response = await fetch(
        `${API_BASE_URL}/api/files/${encodeURIComponent(file.id)}/share`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${session.access_token}`,
            "Content-Type": "application/json",
          },
        }
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || "Could not create share link.");
      }

      if (!result.share_id || !result.share_url) {
        throw new Error(
          "Backend did not return the share ID. Check your fileRoutes.js response."
        );
      }

      setShareLinks((previous) => ({
        ...previous,
        [file.id]: {
          shareId: result.share_id,
          url: result.share_url,
          expiresAt: result.expires_at,
          revoked: false,
        },
      }));

      setMessage(
        "Share link created successfully. Expires at " +
          new Date(result.expires_at).toLocaleTimeString()
      );
    } catch (error) {
      setMessage("Share error: " + error.message);
    } finally {
      setSharingFileId(null);
    }
  };

  // Copy share link
  const handleCopyShareLink = async (url) => {
    try {
      await navigator.clipboard.writeText(url);
      setMessage("Share link copied successfully!");
    } catch {
      setMessage("Could not copy link. Please copy it manually.");
    }
  };

  // Revoke an existing share link
  const handleRevokeShareLink = async (fileId, shareId) => {
    const confirmed = window.confirm(
      "Are you sure you want to revoke this share link? It will stop working immediately."
    );

    if (!confirmed) return;

    setRevokingShareId(shareId);
    setMessage("");

    try {
      const {
        data: { session },
        error: sessionError,
      } = await supabase.auth.getSession();

      if (sessionError || !session) {
        throw new Error("Please log in again.");
      }

      const response = await fetch(
        `${API_BASE_URL}/api/files/${encodeURIComponent(fileId)}/share/${encodeURIComponent(shareId)}/revoke`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${session.access_token}`,
            "Content-Type": "application/json",
          },
        }
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || "Could not revoke share link.");
      }

      setShareLinks((previous) => ({
        ...previous,
        [fileId]: {
          ...previous[fileId],
          revoked: true,
        },
      }));

      setMessage("Share link revoked successfully!");
    } catch (error) {
      setMessage("Revoke error: " + error.message);
    } finally {
      setRevokingShareId(null);
    }
  };

  // Upload a new file or create a new version
  const handleUpload = async (e) => {
    e.preventDefault();

    if (!selectedWorkspaceId || !selectedFile) {
      setMessage("Please select a workspace and file.");
      return;
    }

    if (!ALLOWED_TYPES.includes(selectedFile.type)) {
      setMessage("Only PDF, PNG, JPG and DOCX files are allowed.");
      return;
    }

    if (selectedFile.size > MAX_FILE_SIZE) {
      setMessage("File is larger than the 15 MB limit.");
      return;
    }

    setUploading(true);

console.log("UPLOAD DEBUG:", {
  loggedInUser: user?.id,
  selectedWorkspaceId,
  selectedWorkspaceName: workspaces.find(
    (w) => w.id === selectedWorkspaceId
  )?.name,
  selectedFile: selectedFile.name,
});

setMessage("");

    let newStoragePath = null;
    let createdFileId = null;
    let createdVersionId = null;
    let previousFile = null;

    try {
      const { data: existingFiles, error: findError } = await supabase
        .from("files")
        .select("*")
        .eq("tenant_id", selectedWorkspaceId)
        .eq("name", selectedFile.name)
        .limit(1);

      if (findError) throw findError;

      const existingFile = existingFiles?.[0] || null;
      previousFile = existingFile;

      let oldVersions = [];

      if (existingFile) {
        const { data, error } = await supabase
          .from("file_versions")
          .select("*")
          .eq("file_id", existingFile.id)
          .order("version_number", { ascending: false });

        if (error) throw error;

        oldVersions = data || [];
      }

      const { data: usage, error: usageError } = await supabase.rpc(
        "get_tenant_storage_usage",
        { p_tenant_id: selectedWorkspaceId }
      );

      if (usageError) throw usageError;

      const currentUsage = Number(usage || 0);
      const versionsToRemove = oldVersions.slice(MAX_VERSIONS - 1);

      let bytesToRemove = versionsToRemove.reduce(
        (total, version) => total + Number(version.size_bytes),
        0
      );

      if (existingFile && oldVersions.length === 0) {
        bytesToRemove = 0;
      }

      const projectedUsage =
        currentUsage - bytesToRemove + Number(selectedFile.size);

      if (projectedUsage > MAX_FILE_SIZE) {
        throw new Error(
          `Storage limit exceeded. Required: ${
            (projectedUsage / 1048576).toFixed(2)
          } MB. Limit: 15 MB.`
        );
      }

      const nextVersion = existingFile
        ? Number(existingFile.current_version) + 1
        : 1;

      const safeName = selectedFile.name.replace(
        /[^a-zA-Z0-9._-]/g,
        "_"
      );

      newStoragePath =
        `${selectedWorkspaceId}/${crypto.randomUUID()}-${safeName}`;

      const { error: uploadError } = await supabase.storage
        .from(BUCKET)
        .upload(newStoragePath, selectedFile, {
          contentType: selectedFile.type,
          upsert: false,
        });

      if (uploadError) throw uploadError;

      let fileId;

      if (existingFile) {
        fileId = existingFile.id;

        const { data: currentVersion, error: checkError } =
          await supabase
            .from("file_versions")
            .select("id")
            .eq("file_id", fileId)
            .eq("version_number", existingFile.current_version)
            .maybeSingle();

        if (checkError) throw checkError;

        if (!currentVersion) {
          const { error: previousError } = await supabase
            .from("file_versions")
            .insert({
              file_id: fileId,
              version_number: existingFile.current_version,
              storage_path: existingFile.storage_path,
              size_bytes: existingFile.size_bytes,
              mime_type: existingFile.mime_type,
              uploaded_by: existingFile.owner_id,
            });

          if (previousError) throw previousError;
        }
      } else {
        const { data: newFile, error: insertError } = await supabase
          .from("files")
          .insert({
            tenant_id: selectedWorkspaceId,
            owner_id: user.id,
            name: selectedFile.name,
            mime_type: selectedFile.type,
            size_bytes: selectedFile.size,
            storage_path: newStoragePath,
            current_version: 1,
          })
          .select()
          .single();

        if (insertError) throw insertError;

        fileId = newFile.id;
        createdFileId = fileId;
      }

      const { data: newVersion, error: versionError } = await supabase
        .from("file_versions")
        .insert({
          file_id: fileId,
          version_number: nextVersion,
          storage_path: newStoragePath,
          size_bytes: selectedFile.size,
          mime_type: selectedFile.type,
          uploaded_by: user.id,
        })
        .select()
        .single();

      if (versionError) throw versionError;

      createdVersionId = newVersion.id;
      createdFileId = fileId;

      if (existingFile) {
        const { error: updateError } = await supabase
          .from("files")
          .update({
            storage_path: newStoragePath,
            size_bytes: selectedFile.size,
            mime_type: selectedFile.type,
            current_version: nextVersion,
            updated_at: new Date().toISOString(),
          })
          .eq("id", fileId);

        if (updateError) throw updateError;
      }

      await pruneVersions(fileId);

      setMessage(`Version ${nextVersion} uploaded successfully!`);
      setSelectedFile(null);
      setVersionHistory({});
      await loadFiles(selectedWorkspaceId);
      await loadStorageUsage(selectedWorkspaceId);
      await loadVersionHistory(fileId);
    } catch (error) {
      setMessage("Upload/version error: " + error.message);

      if (createdVersionId) {
        await supabase
          .from("file_versions")
          .delete()
          .eq("id", createdVersionId);
      }

      if (createdFileId && !previousFile) {
        await supabase.from("files").delete().eq("id", createdFileId);
      }

      if (newStoragePath) {
        await supabase.storage.from(BUCKET).remove([newStoragePath]);
      }

      if (previousFile) {
        await supabase
          .from("files")
          .update({
            storage_path: previousFile.storage_path,
            size_bytes: previousFile.size_bytes,
            mime_type: previousFile.mime_type,
            current_version: previousFile.current_version,
          })
          .eq("id", previousFile.id);
      }

      await loadFiles(selectedWorkspaceId);
      await loadStorageUsage(selectedWorkspaceId);
    } finally {
      setUploading(false);
    }
  };

  // Delete a file and all its versions
  const handleDeleteFile = async (file) => {
    const confirmed = window.confirm(
      `Are you sure you want to delete "${file.name}" and all its versions?`
    );

    if (!confirmed) return;

    setMessage("Deleting file...");

    try {
      // Get all versions of this file
      const { data: versions, error: versionsError } = await supabase
        .from("file_versions")
        .select("id, storage_path")
        .eq("file_id", file.id);

      if (versionsError) throw versionsError;

      // Collect current and historical storage paths
      const paths = [
        file.storage_path,
        ...(versions || []).map((version) => version.storage_path),
      ].filter((path, index, array) =>
        path && array.indexOf(path) === index
      );

      // Remove stored files
      if (paths.length > 0) {
        const { error: storageError } = await supabase.storage
          .from(BUCKET)
          .remove(paths);

        if (storageError) throw storageError;
      }

      // Delete share records first, if permitted by RLS
      const { error: sharesError } = await supabase
        .from("file_shares")
        .delete()
        .eq("file_id", file.id);

      if (sharesError) throw sharesError;

      // Delete version records
      const { error: versionsDeleteError } = await supabase
        .from("file_versions")
        .delete()
        .eq("file_id", file.id);

      if (versionsDeleteError) throw versionsDeleteError;

      // Delete main file record
      const { error: fileDeleteError } = await supabase
        .from("files")
        .delete()
        .eq("id", file.id)
        .eq("tenant_id", selectedWorkspaceId);

      if (fileDeleteError) throw fileDeleteError;

      setMessage("File deleted successfully!");

      // Refresh files and storage
      setVersionHistory((previous) => {
        const updated = { ...previous };
        delete updated[file.id];
        return updated;
      });

      setExpandedFileId(null);

      await loadFiles(selectedWorkspaceId);
      await loadStorageUsage(selectedWorkspaceId);
    } catch (error) {
      console.error("Delete file error:", error);
      setMessage("Delete error: " + error.message);
    }
  };

  // Download current file
  const handleDownload = async (file) => {
    setMessage("Preparing download...");

    const { data, error } = await supabase.storage
      .from(BUCKET)
      .createSignedUrl(file.storage_path, 60);

    if (error) {
      setMessage("Download failed: " + error.message);
      return;
    }

    window.open(data.signedUrl, "_blank", "noopener,noreferrer");
    setMessage("Download link created. It expires in 60 seconds.");
  };

  // Download a specific version
  const handleDownloadVersion = async (version) => {
    setMessage("Preparing version download...");

    const { data, error } = await supabase.storage
      .from(BUCKET)
      .createSignedUrl(version.storage_path, 60);

    if (error) {
      setMessage("Version download failed: " + error.message);
      return;
    }

    window.open(data.signedUrl, "_blank", "noopener,noreferrer");
    setMessage(`Version ${version.version_number} download ready.`);
  };

  // Restore an old version as a new version
  const handleRestoreVersion = async (file, version) => {
    if (uploading) return;

    const confirmed = window.confirm(
      `Restore Version ${version.version_number}? This will create a new version.`
    );

    if (!confirmed) return;

    setUploading(true);
    setMessage("Restoring version...");

    let restoredPath = null;
    let insertedVersionId = null;

    try {
      const { data: usage, error: usageError } = await supabase.rpc(
        "get_tenant_storage_usage",
        { p_tenant_id: selectedWorkspaceId }
      );

      if (usageError) throw usageError;

      const { data: versions, error: historyError } = await supabase
        .from("file_versions")
        .select("*")
        .eq("file_id", file.id)
        .order("version_number", { ascending: false });

      if (historyError) throw historyError;

      const versionsToRemove = (versions || []).slice(MAX_VERSIONS - 1);

      const bytesToRemove = versionsToRemove.reduce(
        (total, item) => total + Number(item.size_bytes),
        0
      );

      const projectedUsage =
        Number(usage || 0) -
        bytesToRemove +
        Number(version.size_bytes);

      if (projectedUsage > MAX_FILE_SIZE) {
        throw new Error("Not enough workspace storage to restore this version.");
      }

      const nextVersion = Number(file.current_version) + 1;

      restoredPath =
        `${selectedWorkspaceId}/${crypto.randomUUID()}-restored-${file.name.replace(
          /[^a-zA-Z0-9._-]/g,
          "_"
        )}`;

      const { error: copyError } = await supabase.storage
        .from(BUCKET)
        .copy(version.storage_path, restoredPath);

      if (copyError) throw copyError;

      const { data: newVersion, error: insertError } = await supabase
        .from("file_versions")
        .insert({
          file_id: file.id,
          version_number: nextVersion,
          storage_path: restoredPath,
          size_bytes: version.size_bytes,
          mime_type: version.mime_type,
          uploaded_by: user.id,
        })
        .select()
        .single();

      if (insertError) throw insertError;

      insertedVersionId = newVersion.id;

      const { error: updateError } = await supabase
        .from("files")
        .update({
          storage_path: restoredPath,
          size_bytes: version.size_bytes,
          mime_type: version.mime_type,
          current_version: nextVersion,
          updated_at: new Date().toISOString(),
        })
        .eq("id", file.id);

      if (updateError) throw updateError;

      await pruneVersions(file.id);

      setMessage(
        `Version ${version.version_number} restored as Version ${nextVersion}.`
      );

      await loadFiles(selectedWorkspaceId);
      await loadStorageUsage(selectedWorkspaceId);
      await loadVersionHistory(file.id);
    } catch (error) {
      setMessage("Restore failed: " + error.message);

      if (insertedVersionId) {
        await supabase
          .from("file_versions")
          .delete()
          .eq("id", insertedVersionId);
      }

      if (restoredPath) {
        await supabase.storage.from(BUCKET).remove([restoredPath]);
      }
    } finally {
      setUploading(false);
    }
  };

  // Logout
  const handleLogout = async () => {
    setLoading(true);

    const { error } = await supabase.auth.signOut();

    if (error) {
      setMessage(error.message);
    } else {
      setUser(null);
      setMessage("");
    }

    setLoading(false);
  };

  const selectedWorkspace = workspaces.find(
    (workspace) => workspace.id === selectedWorkspaceId
  );

  const remainingStorage = Math.max(0, MAX_FILE_SIZE - storageUsed);

  const storagePercentage = Math.min(
    (storageUsed / MAX_FILE_SIZE) * 100,
    100
  );

  return (
    <div style={{
      minHeight: "100vh",
      display: "flex",
      justifyContent: "center",
      alignItems: "center",
      background: "#f1f5f9",
      fontFamily: "Arial",
      padding: "20px",
    }}>
      {!user ? (
        <form onSubmit={handleLogin} style={{
          background: "white",
          padding: "35px",
          borderRadius: "12px",
          width: "320px",
          boxShadow: "0 4px 15px rgba(0,0,0,0.1)",
        }}>
          <h1>CampusDrive</h1>
          <p>Sign in to your cloud file vault</p>

          <input
            type="email"
            placeholder="Email address"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            style={{
              width: "100%",
              padding: "12px",
              marginBottom: "15px",
              boxSizing: "border-box",
            }}
          />

          <input
            type="password"
            placeholder="Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            style={{
              width: "100%",
              padding: "12px",
              marginBottom: "15px",
              boxSizing: "border-box",
            }}
          />

          <button type="submit" disabled={loading} style={{
            width: "100%",
            padding: "12px",
            background: "#2563eb",
            color: "white",
            border: "none",
            borderRadius: "6px",
            cursor: "pointer",
          }}>
            {loading ? "Logging in..." : "Login"}
          </button>

          {message && <p>{message}</p>}
        </form>
      ) : (
        <div style={{
          background: "white",
          padding: "35px",
          borderRadius: "12px",
          width: "550px",
          maxWidth: "100%",
          boxShadow: "0 4px 15px rgba(0,0,0,0.1)",
        }}>
          <h1>CampusDrive</h1>
          <p>Welcome, {user.email}</p>

          <hr />

          <h2>Create Workspace</h2>
          <p>Create your cloud storage workspace.</p>

          <form onSubmit={handleCreateWorkspace}>
            <input
              type="text"
              placeholder="Workspace Name"
              value={workspaceName}
              onChange={(e) => handleWorkspaceName(e.target.value)}
              minLength={2}
              maxLength={100}
              required
              style={{
                width: "100%",
                padding: "12px",
                marginBottom: "15px",
                boxSizing: "border-box",
              }}
            />

            <input
              type="text"
              placeholder="Workspace Slug"
              value={workspaceSlug}
              onChange={(e) => setWorkspaceSlug(e.target.value.toLowerCase())}
              pattern="[a-z0-9-]+"
              minLength={3}
              maxLength={50}
              required
              style={{
                width: "100%",
                padding: "12px",
                marginBottom: "15px",
                boxSizing: "border-box",
              }}
            />

            <button type="submit" disabled={loading} style={{
              width: "100%",
              padding: "12px",
              background: "#2563eb",
              color: "white",
              border: "none",
              borderRadius: "6px",
              cursor: "pointer",
            }}>
              {loading ? "Creating..." : "Create Workspace"}
            </button>
          </form>

          <hr />

          <h2>Join Workspace</h2>
          <p>Enter an invitation code to join a workspace.</p>

          <form onSubmit={handleJoinWorkspace}>
            <input
              type="text"
              placeholder="Enter Invite Code"
              value={inviteCode}
              onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
              maxLength={30}
              required
              style={{
                width: "100%",
                padding: "12px",
                marginBottom: "15px",
                boxSizing: "border-box",
              }}
            />

            <button type="submit" disabled={loading} style={{
              width: "100%",
              padding: "12px",
              background: "#16a34a",
              color: "white",
              border: "none",
              borderRadius: "6px",
              cursor: "pointer",
            }}>
              {loading ? "Joining..." : "Join Workspace"}
            </button>
          </form>

          <hr />

          <h2>My Workspaces</h2>

          {loadingWorkspaces ? (
            <p>Loading workspaces...</p>
          ) : workspaces.length === 0 ? (
            <p>You have not joined any workspaces yet.</p>
          ) : (
            workspaces.map((workspace) => (
              <div
                key={workspace.id}
                style={{
                  border: "1px solid #cbd5e1",
                  borderRadius: "8px",
                  padding: "15px",
                  marginBottom: "12px",
                  background: "#f8fafc",
                }}
              >
                <h3>{workspace.name}</h3>
                <p>Slug: {workspace.slug}</p>
                <p>Role: <strong>{workspace.role}</strong></p>

                <p style={{
                  fontSize: "12px",
                  overflowWrap: "anywhere",
                }}>
                  Workspace ID: {workspace.id}
                </p>

                {workspace.role === "owner" && (
                  <div style={{
                    marginTop: "12px",
                    padding: "10px",
                    background: "#eff6ff",
                    borderRadius: "6px",
                  }}>
                    <p><strong>Invitation Code:</strong></p>

                    {workspace.inviteCode ? (
                      <>
                        <p style={{
                          fontWeight: "bold",
                          letterSpacing: "1px",
                        }}>
                          {workspace.inviteCode}
                        </p>

                        <button
                          type="button"
                          onClick={() =>
                            handleCopyInviteCode(workspace.inviteCode)
                          }
                          style={{
                            padding: "8px 12px",
                            background: "#2563eb",
                            color: "white",
                            border: "none",
                            borderRadius: "5px",
                            cursor: "pointer",
                          }}
                        >
                          Copy Invite Code
                        </button>
                      </>
                    ) : (
                      <p>Invitation code could not be loaded.</p>
                    )}
                  </div>
                )}
              </div>
            ))
          )}

          <hr />

          <h2>File Management</h2>
          <p>Upload and download files in your workspace.</p>

          <label><strong>Select Workspace</strong></label>

          <select
            value={selectedWorkspaceId}
            onChange={(e) => setSelectedWorkspaceId(e.target.value)}
            disabled={workspaces.length === 0}
            style={{
              width: "100%",
              padding: "12px",
              marginTop: "8px",
              marginBottom: "15px",
            }}
          >
            <option value="">Choose a workspace</option>
            {workspaces.map((workspace) => (
              <option key={workspace.id} value={workspace.id}>
                {workspace.name}
              </option>
            ))}
          </select>

          {selectedWorkspace && (
            <>
              {/* Storage meter */}
              <div style={{
                marginBottom: "20px",
                padding: "15px",
                background: "#eff6ff",
                borderRadius: "8px",
              }}>
                <h3>Workspace Storage</h3>

                <p>
                  {(storageUsed / 1048576).toFixed(2)} MB used / 15 MB
                </p>

                <div style={{
                  width: "100%",
                  height: "12px",
                  background: "#cbd5e1",
                  borderRadius: "10px",
                  overflow: "hidden",
                }}>
                  <div style={{
                    width: `${storagePercentage}%`,
                    height: "100%",
                    background: "#2563eb",
                    borderRadius: "10px",
                  }} />
                </div>

                <p>
                  Remaining: {(remainingStorage / 1048576).toFixed(2)} MB
                </p>
              </div>

              {/* Upload form */}
              <form onSubmit={handleUpload} style={{
                padding: "15px",
                background: "#f8fafc",
                border: "1px solid #cbd5e1",
                borderRadius: "8px",
              }}>
                <h3>Upload File</h3>

                <input
                  type="file"
                  accept=".pdf,.png,.jpg,.jpeg,.docx"
                  onChange={(e) =>
                    setSelectedFile(e.target.files?.[0] || null)
                  }
                  disabled={uploading}
                  style={{
                    width: "100%",
                    marginBottom: "12px",
                  }}
                />

                {selectedFile && (
                  <p>
                    Selected: {selectedFile.name}
                    <br />
                    Size: {(selectedFile.size / 1048576).toFixed(2)} MB
                  </p>
                )}

                <p style={{ fontSize: "13px", color: "#475569" }}>
                  Allowed: PDF, PNG, JPG, DOCX. Maximum 15 MB per file.
                </p>

                <button
                  type="submit"
                  disabled={uploading || !selectedFile}
                  style={{
                    width: "100%",
                    padding: "12px",
                    background: "#16a34a",
                    color: "white",
                    border: "none",
                    borderRadius: "6px",
                    cursor: "pointer",
                  }}
                >
                  {uploading ? "Uploading..." : "Upload File"}
                </button>
              </form>

              {/* Workspace files */}
              <h3>Workspace Files</h3>

              <button
                type="button"
                onClick={() => {
                  loadFiles();
                  loadStorageUsage();
                }}
                disabled={loadingFiles}
                style={{
                  padding: "8px 12px",
                  marginBottom: "12px",
                }}
              >
                Refresh Files
              </button>

              {loadingFiles ? (
                <p>Loading files...</p>
              ) : files.length === 0 ? (
                <p>No files uploaded in this workspace yet.</p>
              ) : (
                files.map((file) => (
                  <div
                    key={file.id}
                    style={{
                      border: "1px solid #cbd5e1",
                      borderRadius: "8px",
                      padding: "12px",
                      marginBottom: "10px",
                      overflowWrap: "anywhere",
                    }}
                  >
                    <strong>{file.name}</strong>

                    <p style={{ fontSize: "13px" }}>
                      Size: {(Number(file.size_bytes) / 1048576).toFixed(2)} MB
                    </p>

                    <p style={{ fontSize: "13px" }}>
                      Current Version: {file.current_version}
                    </p>

                    <button
                      type="button"
                      onClick={() => handleDownload(file)}
                      style={{
                        padding: "8px 12px",
                        background: "#2563eb",
                        color: "white",
                        border: "none",
                        borderRadius: "5px",
                        cursor: "pointer",
                        marginRight: "8px",
                      }}
                    >
                      Download Current
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDeleteFile(file)}
                      disabled={uploading}
                      style={{
                        padding: "8px 12px",
                        background: "#dc2626",
                        color: "white",
                        border: "none",
                        borderRadius: "5px",
                        cursor: "pointer",
                        marginRight: "8px",
                        marginTop: "8px",
                      }}
                    >
                      Delete
                    </button>

                    {/* Create share link */}
                    <button
                      type="button"
                      disabled={sharingFileId === file.id}
                      onClick={() => handleCreateShareLink(file)}
                      style={{
                        padding: "8px 12px",
                        background: "#16a34a",
                        color: "white",
                        border: "none",
                        borderRadius: "5px",
                        cursor: "pointer",
                        marginRight: "8px",
                        marginTop: "8px",
                      }}
                    >
                      {sharingFileId === file.id
                        ? "Creating..."
                        : "Create Share Link"}
                    </button>

                    {/* Display, copy and revoke share link */}
                    {shareLinks[file.id] && (
                      <div style={{
                        marginTop: "10px",
                        padding: "10px",
                        background: "#eff6ff",
                        borderRadius: "6px",
                      }}>
                        <p><strong>Share Link (10 minutes)</strong></p>

                        <p style={{
                          overflowWrap: "anywhere",
                          fontSize: "13px",
                        }}>
                          {shareLinks[file.id].url}
                        </p>

                        <p style={{ fontSize: "13px" }}>
                          Expires at: {
                            new Date(
                              shareLinks[file.id].expiresAt
                            ).toLocaleTimeString()
                          }
                        </p>

                        {shareLinks[file.id].revoked ? (
                          <p style={{
                            color: "#dc2626",
                            fontWeight: "bold",
                          }}>
                            This share link has been revoked.
                          </p>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                handleCopyShareLink(
                                  shareLinks[file.id].url
                                )
                              }
                              style={{
                                padding: "7px 12px",
                                background: "#2563eb",
                                color: "white",
                                border: "none",
                                borderRadius: "5px",
                                cursor: "pointer",
                                marginRight: "8px",
                              }}
                            >
                              Copy Share Link
                            </button>

                            <button
                              type="button"
                              disabled={
                                revokingShareId ===
                                shareLinks[file.id].shareId
                              }
                              onClick={() =>
                                handleRevokeShareLink(
                                  file.id,
                                  shareLinks[file.id].shareId
                                )
                              }
                              style={{
                                padding: "7px 12px",
                                background: "#dc2626",
                                color: "white",
                                border: "none",
                                borderRadius: "5px",
                                cursor: "pointer",
                              }}
                            >
                              {revokingShareId ===
                              shareLinks[file.id].shareId
                                ? "Revoking..."
                                : "Revoke Link"}
                            </button>
                          </>
                        )}
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={async () => {
                        if (expandedFileId === file.id) {
                          setExpandedFileId(null);
                        } else {
                          setExpandedFileId(file.id);
                          await loadVersionHistory(file.id);
                        }
                      }}
                      style={{
                        padding: "8px 12px",
                        background: "#475569",
                        color: "white",
                        border: "none",
                        borderRadius: "5px",
                        cursor: "pointer",
                        marginTop: "8px",
                      }}
                    >
                      {expandedFileId === file.id
                        ? "Hide History"
                        : "Version History"}
                    </button>

                    {expandedFileId === file.id && (
                      <div style={{
                        marginTop: "12px",
                        padding: "12px",
                        background: "#f1f5f9",
                        borderRadius: "8px",
                      }}>
                        <strong>Version History</strong>

                        {!versionHistory[file.id] ? (
                          <p>Loading versions...</p>
                        ) : versionHistory[file.id].length === 0 ? (
                          <p>No version history available.</p>
                        ) : (
                          versionHistory[file.id].map((version) => (
                            <div
                              key={version.id}
                              style={{
                                borderBottom: "1px solid #cbd5e1",
                                padding: "10px 0",
                              }}
                            >
                              <strong>
                                Version {version.version_number}
                                {Number(version.version_number) ===
                                  Number(file.current_version)
                                  ? " (Current)"
                                  : ""}
                              </strong>

                              <p style={{ fontSize: "12px" }}>
                                Size: {
                                  (Number(version.size_bytes) / 1048576)
                                    .toFixed(2)
                                } MB
                              </p>

                              <button
                                type="button"
                                onClick={() =>
                                  handleDownloadVersion(version)
                                }
                                style={{
                                  padding: "6px 10px",
                                  marginRight: "6px",
                                  background: "#2563eb",
                                  color: "white",
                                  border: "none",
                                  borderRadius: "4px",
                                  cursor: "pointer",
                                }}
                              >
                                Download
                              </button>

                              {Number(version.version_number) !==
                                Number(file.current_version) && (
                                <button
                                  type="button"
                                  disabled={uploading}
                                  onClick={() =>
                                    handleRestoreVersion(file, version)
                                  }
                                  style={{
                                    padding: "6px 10px",
                                    background: "#16a34a",
                                    color: "white",
                                    border: "none",
                                    borderRadius: "4px",
                                    cursor: "pointer",
                                  }}
                                >
                                  Restore
                                </button>
                              )}
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                ))
              )}
            </>
          )}

          {message && (
            <p style={{
              overflowWrap: "anywhere",
              padding: "10px",
              background: "#f1f5f9",
              borderRadius: "6px",
            }}>
              {message}
            </p>
          )}

          <hr />

          <button
            onClick={handleLogout}
            disabled={loading || uploading}
            style={{
              width: "100%",
              padding: "12px",
              marginTop: "10px",
              background: "#dc2626",
              color: "white",
              border: "none",
              borderRadius: "6px",
              cursor: "pointer",
            }}
          >
            Logout
          </button>
        </div>
      )}
    </div>
  );
}

export default App;
