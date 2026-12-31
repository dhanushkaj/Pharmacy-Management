#!/bin/bash
# =============================================================================
# Pharmacy Database Backup to Google Drive
# Runs every 6 hours via launchd
# Reads configuration from backup_config.json
# =============================================================================

# Load configuration from backup_config.json
CONFIG_FILE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/backup_config.json"
if [ ! -f "$CONFIG_FILE" ]; then
    echo "ERROR: backup_config.json not found at $CONFIG_FILE"
    exit 1
fi

# Parse JSON config (using jq if available, otherwise basic grep)
if command -v jq &> /dev/null; then
    DB_NAME=$(jq -r '.database.name' "$CONFIG_FILE")
    DB_USER=$(jq -r '.database.user' "$CONFIG_FILE")
    DB_PASSWORD=$(jq -r '.database.password' "$CONFIG_FILE")
    DB_HOST=$(jq -r '.database.host' "$CONFIG_FILE")
    DB_PORT=$(jq -r '.database.port' "$CONFIG_FILE")
    GDRIVE_REMOTE=$(jq -r '(.gdrive.remote // .gdrive.remote_name // "gdrive")' "$CONFIG_FILE")
    GDRIVE_FOLDER=$(jq -r '(.gdrive.folder // "PharmacyBackups")' "$CONFIG_FILE")
    KEEP_LOCAL_BACKUPS=$(jq -r '(.retention.local_backups // .local_storage.keep_local_backups // .retention.keep_local_backups // 5)' "$CONFIG_FILE")
    KEEP_GDRIVE_BACKUPS=$(jq -r '(.retention.gdrive_backups // .retention.keep_gdrive_backups // 30)' "$CONFIG_FILE")
    PRESCRIPTION_BACKUP_ENABLED=$(jq -r '.prescriptions.enabled // true' "$CONFIG_FILE")
    PRESCRIPTION_STORAGE_DIR=$(jq -r '.prescriptions.macos_directory // empty' "$CONFIG_FILE")
    PRESCRIPTION_GDRIVE_SUBFOLDER=$(jq -r '.prescriptions.gdrive_subfolder // "Prescriptions"' "$CONFIG_FILE")
    KEEP_LOCAL_PRESCRIPTION_ARCHIVES=$(jq -r '.prescriptions.keep_local_archives // 5' "$CONFIG_FILE")
    KEEP_GDRIVE_PRESCRIPTION_ARCHIVES=$(jq -r '.prescriptions.keep_gdrive_archives // 30' "$CONFIG_FILE")
else
    # Fallback: hardcoded defaults if jq not available
    DB_NAME="pharmacy"
    DB_USER="pharmacy"
    DB_PASSWORD="pharmacy"
    DB_HOST="localhost"
    DB_PORT="5432"
    GDRIVE_REMOTE="gdrive"
    GDRIVE_FOLDER="PharmacyBackups"
    KEEP_LOCAL_BACKUPS=5
    KEEP_GDRIVE_BACKUPS=30
    PRESCRIPTION_BACKUP_ENABLED=true
    PRESCRIPTION_STORAGE_DIR=""
    PRESCRIPTION_GDRIVE_SUBFOLDER="Prescriptions"
    KEEP_LOCAL_PRESCRIPTION_ARCHIVES=5
    KEEP_GDRIVE_PRESCRIPTION_ARCHIVES=30
fi

if [ -z "$PRESCRIPTION_STORAGE_DIR" ]; then
    PRESCRIPTION_STORAGE_DIR="$HOME/Library/Application Support/PharmacyManagement/Prescriptions"
fi
PRESCRIPTION_GDRIVE_FOLDER="$GDRIVE_FOLDER/$PRESCRIPTION_GDRIVE_SUBFOLDER"

# Local backup directory
BACKUP_DIR="$HOME/pharmacy_backups"
LOG_FILE="$BACKUP_DIR/backup.log"

# =============================================================================
# Functions
# =============================================================================

log() {
    echo "[$(date '+%Y-%m-%d %H:%M:%S')] $1" | tee -a "$LOG_FILE"
}

error_exit() {
    log "ERROR: $1"
    exit 1
}

# =============================================================================
# Main Script
# =============================================================================

# Create backup directory if it doesn't exist
mkdir -p "$BACKUP_DIR"

log "=========================================="
log "Starting database backup..."

# Generate backup filename with timestamp
TIMESTAMP=$(date '+%Y%m%d_%H%M%S')
BACKUP_FILE="pharmacy_backup_${TIMESTAMP}.sql"
BACKUP_PATH="$BACKUP_DIR/$BACKUP_FILE"
COMPRESSED_FILE="${BACKUP_FILE}.gz"
COMPRESSED_PATH="${BACKUP_PATH}.gz"

# Set PostgreSQL password
export PGPASSWORD="$DB_PASSWORD"

# Create database dump
log "Creating PostgreSQL dump..."
pg_dump -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME" -F p -f "$BACKUP_PATH"

if [ $? -ne 0 ]; then
    error_exit "Database dump failed!"
fi

# Compress the backup
log "Compressing backup..."
gzip -f "$BACKUP_PATH"

if [ $? -ne 0 ]; then
    error_exit "Compression failed!"
fi

BACKUP_SIZE=$(ls -lh "$COMPRESSED_PATH" | awk '{print $5}')
log "Backup created: $COMPRESSED_FILE (Size: $BACKUP_SIZE)"

PRESCRIPTION_ARCHIVE_PATH=""
PRESCRIPTION_BACKUP_FAILED=0
if [ "$PRESCRIPTION_BACKUP_ENABLED" = "true" ]; then
    if [ ! -d "$PRESCRIPTION_STORAGE_DIR" ]; then
        log "Prescription backup skipped: configured storage directory is not present."
    elif find "$PRESCRIPTION_STORAGE_DIR" -type f -print -quit | grep -q .; then
        PRESCRIPTION_ARCHIVE_FILE="prescriptions_backup_${TIMESTAMP}.tar.gz"
        PRESCRIPTION_ARCHIVE_PATH="$BACKUP_DIR/$PRESCRIPTION_ARCHIVE_FILE"
        if tar -czf "$PRESCRIPTION_ARCHIVE_PATH" -C "$PRESCRIPTION_STORAGE_DIR" .; then
            log "Prescription archive created: $PRESCRIPTION_ARCHIVE_FILE"
        else
            log "ERROR: Prescription archive creation failed."
            rm -f "$PRESCRIPTION_ARCHIVE_PATH"
            PRESCRIPTION_ARCHIVE_PATH=""
            PRESCRIPTION_BACKUP_FAILED=1
        fi
    else
        log "Prescription backup skipped: storage directory contains no files."
    fi
fi

# Check if rclone is installed
if ! command -v rclone &> /dev/null; then
    log "WARNING: rclone is not installed. Skipping Google Drive upload."
    log "Install rclone with: brew install rclone"
    log "Then configure with: rclone config"
    if [ -n "$PRESCRIPTION_ARCHIVE_PATH" ] || [ "$PRESCRIPTION_BACKUP_FAILED" -ne 0 ]; then
        log "ERROR: Prescription archive could not be uploaded because rclone is unavailable."
        unset PGPASSWORD
        exit 1
    fi
    exit 0
fi

# Check if rclone remote is configured
if ! rclone listremotes | grep -q "^${GDRIVE_REMOTE}:"; then
    log "WARNING: rclone remote '$GDRIVE_REMOTE' is not configured."
    log "Run 'rclone config' to set up Google Drive."
    log "Backup saved locally at: $COMPRESSED_PATH"
    if [ -n "$PRESCRIPTION_ARCHIVE_PATH" ] || [ "$PRESCRIPTION_BACKUP_FAILED" -ne 0 ]; then
        log "ERROR: Prescription archive could not be uploaded because the Google Drive remote is unavailable."
        unset PGPASSWORD
        exit 1
    fi
    exit 0
fi

# Upload to Google Drive
log "Uploading to Google Drive..."
rclone copy "$COMPRESSED_PATH" "${GDRIVE_REMOTE}:${GDRIVE_FOLDER}/" --progress

if [ $? -eq 0 ]; then
    log "Successfully uploaded to Google Drive: ${GDRIVE_FOLDER}/${COMPRESSED_FILE}"
else
    log "WARNING: Google Drive upload failed. Backup saved locally."
fi

if [ -n "$PRESCRIPTION_ARCHIVE_PATH" ]; then
    PRESCRIPTION_GDRIVE_PATH="${GDRIVE_REMOTE}:${GDRIVE_FOLDER}/${PRESCRIPTION_GDRIVE_SUBFOLDER}/"
    log "Uploading prescription archive to Google Drive..."
    if rclone copy "$PRESCRIPTION_ARCHIVE_PATH" "$PRESCRIPTION_GDRIVE_PATH" --progress; then
        log "Prescription archive uploaded to Google Drive: ${PRESCRIPTION_GDRIVE_FOLDER}/${PRESCRIPTION_ARCHIVE_FILE}"
    else
        log "ERROR: Prescription archive upload failed. Local archive retained."
        PRESCRIPTION_BACKUP_FAILED=1
    fi
fi

# Clean up old local backups (keep last N)
log "Cleaning up old local backups..."
cd "$BACKUP_DIR"
ls -t pharmacy_backup_*.sql.gz 2>/dev/null | tail -n +$((KEEP_LOCAL_BACKUPS + 1)) | xargs -r rm -f

if [ -n "$PRESCRIPTION_ARCHIVE_PATH" ]; then
    ls -t prescriptions_backup_*.tar.gz 2>/dev/null | tail -n +$((KEEP_LOCAL_PRESCRIPTION_ARCHIVES + 1)) | while IFS= read -r file; do
        [ -n "$file" ] && rm -f "$file"
    done
fi

# Clean up old Drive prescription archives only after the new archive uploaded successfully.
if [ -n "$PRESCRIPTION_ARCHIVE_PATH" ] && [ "$PRESCRIPTION_BACKUP_FAILED" -eq 0 ]; then
    PRESCRIPTION_GDRIVE_PATH="${GDRIVE_REMOTE}:${GDRIVE_FOLDER}/${PRESCRIPTION_GDRIVE_SUBFOLDER}/"
    OLD_PRESCRIPTION_ARCHIVES=$(rclone lsf "$PRESCRIPTION_GDRIVE_PATH" --files-only 2>/dev/null | grep -E '^prescriptions_backup_[0-9]{8}_[0-9]{6}\.tar\.gz$' | sort -r | tail -n +$((KEEP_GDRIVE_PRESCRIPTION_ARCHIVES + 1)))
    while IFS= read -r file; do
        if [ -n "$file" ]; then
            rclone deletefile "${PRESCRIPTION_GDRIVE_PATH}${file}"
            log "Deleted old Google Drive prescription archive: $file"
        fi
    done <<< "$OLD_PRESCRIPTION_ARCHIVES"
fi

# Clean up old Google Drive backups (keep last N)
log "Cleaning up old Google Drive backups..."
OLD_GDRIVE_FILES=$(rclone ls "${GDRIVE_REMOTE}:${GDRIVE_FOLDER}/" 2>/dev/null | awk '{print $2}' | sort -r | tail -n +$((KEEP_GDRIVE_BACKUPS + 1)))
for file in $OLD_GDRIVE_FILES; do
    rclone delete "${GDRIVE_REMOTE}:${GDRIVE_FOLDER}/${file}"
    log "Deleted old backup from Google Drive: $file"
done

log "Backup completed successfully!"
log "=========================================="

# Unset password
unset PGPASSWORD

if [ "$PRESCRIPTION_BACKUP_FAILED" -ne 0 ]; then
    log "Backup task finished with a prescription backup error."
    exit 1
fi

exit 0
