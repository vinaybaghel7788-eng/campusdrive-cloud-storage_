# CampusDrive – Multi-Tenant Cloud File Storage Platform

## 1. Project Overview

CampusDrive is a cloud-based file storage and sharing platform designed for colleges, departments, clubs, and organizations.

It allows multiple workspaces (tenants) to securely upload, manage, organize, share, and maintain versions of files using cloud storage.

The application uses React for the frontend, Node.js and Express for the backend, and Supabase for authentication, database management, and cloud storage.

## 2. Key Features

- User authentication using Supabase Auth.
- Create and manage separate workspaces.
- Invite members using workspace invitation codes.
- Role-based access with owner, admin, and member roles.
- Upload PDF, PNG, JPEG, and DOCX files.
- Secure file downloads using signed URLs.
- Delete files and release storage quota.
- Maintain file version history.
- Restore previous file versions.
- Retain the latest three file versions.
- Generate shareable file links.
- Share links expire after 10 minutes.
- Revoke active share links.
- Track workspace storage usage.
- Tenant-based data isolation.

## 3. Technologies Used

| Component | Technology |
|---|---|
| Frontend | React.js |
| Build Tool | Vite |
| Backend | Node.js |
| Backend Framework | Express.js |
| Database | Supabase PostgreSQL |
| Authentication | Supabase Auth |
| Cloud Storage | Supabase Storage |
| API | REST API |
| Security | JWT, Supabase RLS, Helmet |
| Development | Visual Studio Code |

## 4. Project Structure

```text
campus_drive_cloud_project/
│
├── frontend/
│   ├── src/
│   ├── public/
│   ├── .env
│   └── package.json
│
├── backend/
│   ├── middleware/
│   ├── routes/
│   ├── services/
│   ├── server.js
│   ├── .env
│   └── package.json
│
├── database/
│
├── docs/
│
└── README.md
```

## 5. Database Design

The application uses Supabase PostgreSQL.

Main database tables:

- `profiles` – User profile information.
- `tenants` – Workspace information.
- `memberships` – User membership and roles.
- `files` – Uploaded file metadata.
- `file_versions` – File version history.
- `file_shares` – File-sharing information.
- `activity_logs` – Records user activities.

Row Level Security (RLS) policies help protect workspace data and restrict unauthorized access.

## 6. Cloud Storage Configuration

Storage provider: Supabase Storage

Bucket name: `campusdrive-files`

Configuration:

- Maximum file size: 15 MB.
- Supported formats: PDF, PNG, JPEG, DOCX.
- Maximum retained versions: 3.
- Share link validity: 10 minutes.
- Workspace storage quota: 15 MB.

The storage bucket is private, and signed URLs are used for secure downloads.

## 7. Installation and Setup

### Prerequisites

- Node.js
- npm
- Supabase account
- Visual Studio Code (recommended)

### Step 1: Configure the Frontend

Open a terminal:

```bash
cd frontend
npm install
```

Create a `.env` file inside the frontend folder:

```env
VITE_SUPABASE_URL=YOUR_SUPABASE_PROJECT_URL
VITE_SUPABASE_PUBLISHABLE_KEY=YOUR_SUPABASE_PUBLISHABLE_KEY
```

Start the frontend:

```bash
npm run dev
```

Frontend URL:

`http://localhost:5173`

### Step 2: Configure the Backend

Open another terminal:

```bash
cd backend
npm install
```

Create a `.env` file inside the backend folder:

```env
PORT=5000
SUPABASE_URL=YOUR_SUPABASE_PROJECT_URL
SUPABASE_PUBLISHABLE_KEY=YOUR_SUPABASE_PUBLISHABLE_KEY
SUPABASE_SERVICE_ROLE_KEY=YOUR_BACKEND_SECRET_KEY
FRONTEND_URL=http://localhost:5173
```

Never expose the backend secret key in frontend code or upload it to GitHub.

Start the backend:

```bash
npm run dev
```

Backend URL:

`http://localhost:5000`

## 8. API Endpoints

| Method | Endpoint | Description |
|---|---|---|
| GET | `/` | Check backend API |
| GET | `/health` | Backend health check |
| POST | `/api/files/upload` | Upload a file |
| POST | `/api/files/:id/share` | Create a share link |
| POST | `/api/files/:id/share/:shareId/revoke` | Revoke a share link |
| GET | `/s/:token` | Access a shared file |

Protected endpoints require a valid Supabase Bearer token.

## 9. Security Features

- JWT-based authentication.
- Supabase Row Level Security.
- Tenant-based access control.
- Role-based permissions.
- Private cloud storage.
- Time-limited signed download URLs.
- Expiring and revocable share links.
- Helmet security headers.
- API rate limiting.
- Backend-only service role credentials.

## 10. Testing

The following features have been tested during development:

- User login and logout.
- Workspace creation.
- Workspace joining using invitation codes.
- Owner and member access.
- File uploading.
- File version uploading.
- File downloading.
- File deletion and storage quota updates.
- Version restoration.
- Share link generation.
- Share link revocation.
- Backend health endpoint.
- Frontend production build.

## 11. Production Build

To generate the production frontend build:

```bash
cd frontend
npm run build
```

Production files are generated inside:

`frontend/dist/`

## 12. Future Enhancements

- Public cloud deployment.
- Configurable storage quotas.
- Advanced file search and filtering.
- Improved activity dashboard.
- Email-based workspace invitations.
- Additional administrative controls.

## 13. Conclusion

CampusDrive provides a cloud-based platform for secure file management and collaboration.

It demonstrates important cloud computing concepts such as multi-tenancy, authentication, authorization, cloud storage, database management, REST APIs, and file version control.

**Project Name:** CampusDrive

**Project Type:** Multi-Tenant Cloud File Storage and Sharing Platform

**Domain:** Cloud Computing
