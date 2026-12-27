
const BUCKET_NAME = "campus-files";

// Upload file
async function uploadFile(supabase, file, filePath) {
  const { data, error } = await supabase.storage
    .from(BUCKET_NAME)
    .upload(filePath, file.buffer, {
      contentType: file.mimetype,
      upsert: false
    });

  if (error) throw new Error(error.message);

  return data;
}

// Generate temporary download URL
async function getDownloadUrl(supabase, filePath) {
  const { data, error } = await supabase.storage
    .from(BUCKET_NAME)
    .createSignedUrl(filePath, 600);

  if (error) throw new Error(error.message);

  return data.signedUrl;
}

// Delete file
async function deleteFile(supabase, filePath) {
  const { data, error } = await supabase.storage
    .from(BUCKET_NAME)
    .remove([filePath]);

  if (error) throw new Error(error.message);

  return data;
}

module.exports = {
  uploadFile,
  getDownloadUrl,
  deleteFile
};
