# =============================================================================
# Pharmacy Database Backup to Google Drive (Windows PowerShell)
# Runs every 6 hours via Windows Task Scheduler
# Reads configuration from backup_config.json
# =============================================================================

# Load configuration from backup_config.json
$ConfigFile = Split-Path $MyInvocation.MyCommand.Path | Join-Path -ChildPath "backup_config.json"
if (-not (Test-Path $ConfigFile)) {
    Write-Host "ERROR: backup_config.json not found at $ConfigFile"
    exit 1
}

$Config = Get-Content $ConfigFile | ConvertFrom-Json

# Database configuration from config file
$DB_NAME = $Config.database.name
$DB_USER = $Config.database.user
$DB_PASSWORD = $Config.database.password
$DB_HOST = $Config.database.host
$DB_PORT = $Config.database.port

# Google Drive configuration from config file
$GDRIVE_REMOTE = if ($Config.gdrive.remote) { $Config.gdrive.remote } elseif ($Config.gdrive.remote_name) { $Config.gdrive.remote_name } else { "gdrive" }
$GDRIVE_FOLDER = if ($Config.gdrive.folder) { $Config.gdrive.folder } else { "PharmacyBackups" }

# Prescription storage and archive settings
$PrescriptionSettings = $Config.prescriptions
$PRESCRIPTION_BACKUP_ENABLED = $true
if ($null -ne $PrescriptionSettings.enabled) {
    $PRESCRIPTION_BACKUP_ENABLED = [bool]$PrescriptionSettings.enabled
}
$PRESCRIPTION_STORAGE_DIR = $PrescriptionSettings.windows_directory
if (-not $PRESCRIPTION_STORAGE_DIR) {
    $PRESCRIPTION_STORAGE_DIR = "%ProgramData%\PharmacyManagement\Prescriptions"
}
$PRESCRIPTION_STORAGE_DIR = [Environment]::ExpandEnvironmentVariables($PRESCRIPTION_STORAGE_DIR)
$PRESCRIPTION_GDRIVE_SUBFOLDER = if ($PrescriptionSettings.gdrive_subfolder) { $PrescriptionSettings.gdrive_subfolder } else { "Prescriptions" }
$PRESCRIPTION_GDRIVE_FOLDER = "$GDRIVE_FOLDER/$PRESCRIPTION_GDRIVE_SUBFOLDER"
$KEEP_LOCAL_PRESCRIPTION_ARCHIVES = if ($PrescriptionSettings.keep_local_archives -ne $null) { $PrescriptionSettings.keep_local_archives } else { 5 }
$KEEP_GDRIVE_PRESCRIPTION_ARCHIVES = if ($PrescriptionSettings.keep_gdrive_archives -ne $null) { $PrescriptionSettings.keep_gdrive_archives } else { 30 }

# Local backup directory
$BACKUP_DIR = "$env:USERPROFILE\pharmacy_backups"
$LOG_FILE = "$BACKUP_DIR\backup.log"

# Retention settings from config file
$KEEP_LOCAL_BACKUPS = if ($Config.retention.local_backups -ne $null) { $Config.retention.local_backups } elseif ($Config.local_storage.keep_local_backups -ne $null) { $Config.local_storage.keep_local_backups } elseif ($Config.retention.keep_local_backups -ne $null) { $Config.retention.keep_local_backups } else { 5 }
$KEEP_GDRIVE_BACKUPS = if ($Config.retention.gdrive_backups -ne $null) { $Config.retention.gdrive_backups } elseif ($Config.retention.keep_gdrive_backups -ne $null) { $Config.retention.keep_gdrive_backups } else { 30 }

# PostgreSQL bin path (update if different)
$PG_BIN_PATH = if ($Config.postgresql -and $Config.postgresql.bin_path) { $Config.postgresql.bin_path } else { "C:\Program Files\PostgreSQL\18\bin" }

# =============================================================================
# Functions
# =============================================================================

function Write-Log {
    param([string]$Message)
    $timestamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
    $logMessage = "[$timestamp] $Message"
    Write-Host $logMessage
    Add-Content -Path $LOG_FILE -Value $logMessage
}

function Exit-WithError {
    param([string]$Message)
    Write-Log "ERROR: $Message"
    exit 1
}

# =============================================================================
# Main Script
# =============================================================================

# Create backup directory if it doesn't exist
if (-not (Test-Path $BACKUP_DIR)) {
    New-Item -ItemType Directory -Path $BACKUP_DIR -Force | Out-Null
}

Write-Log "=========================================="
Write-Log "Starting database backup..."

# Generate backup filename with timestamp
$TIMESTAMP = Get-Date -Format "yyyyMMdd_HHmmss"
$BACKUP_FILE = "pharmacy_backup_$TIMESTAMP.sql"
$BACKUP_PATH = "$BACKUP_DIR\$BACKUP_FILE"
$COMPRESSED_FILE = "$BACKUP_FILE.gz"
$COMPRESSED_PATH = "$BACKUP_PATH.gz"

# Set PostgreSQL password environment variable
$env:PGPASSWORD = $DB_PASSWORD

# Check if pg_dump exists
$pgDumpPath = "$PG_BIN_PATH\pg_dump.exe"
if (-not (Test-Path $pgDumpPath)) {
    # Try to find pg_dump in PATH
    $pgDumpPath = (Get-Command pg_dump -ErrorAction SilentlyContinue).Path
    if (-not $pgDumpPath) {
        Exit-WithError "pg_dump not found. Please update PG_BIN_PATH in the script or add PostgreSQL to PATH."
    }
}

# Create database dump
Write-Log "Creating PostgreSQL dump..."
$pgDumpArgs = @(
    "-h", $DB_HOST,
    "-p", $DB_PORT,
    "-U", $DB_USER,
    "-d", $DB_NAME,
    "-F", "p",
    "-f", $BACKUP_PATH
)

$process = Start-Process -FilePath $pgDumpPath -ArgumentList $pgDumpArgs -Wait -NoNewWindow -PassThru
if ($process.ExitCode -ne 0) {
    Exit-WithError "Database dump failed!"
}

# Compress the backup using .NET compression
Write-Log "Compressing backup..."
try {
    $sourceBytes = [System.IO.File]::ReadAllBytes($BACKUP_PATH)
    $outputStream = [System.IO.File]::Create($COMPRESSED_PATH)
    $gzipStream = New-Object System.IO.Compression.GZipStream($outputStream, [System.IO.Compression.CompressionMode]::Compress)
    $gzipStream.Write($sourceBytes, 0, $sourceBytes.Length)
    $gzipStream.Close()
    $outputStream.Close()
    
    # Remove uncompressed file
    Remove-Item $BACKUP_PATH -Force
} catch {
    Exit-WithError "Compression failed: $_"
}

$backupSize = (Get-Item $COMPRESSED_PATH).Length / 1MB
$backupSizeFormatted = "{0:N2} MB" -f $backupSize
Write-Log "Backup created: $COMPRESSED_FILE (Size: $backupSizeFormatted)"

$PRESCRIPTION_ARCHIVE_PATH = $null
$PRESCRIPTION_BACKUP_FAILED = $false
if ($PRESCRIPTION_BACKUP_ENABLED) {
    if (-not (Test-Path -LiteralPath $PRESCRIPTION_STORAGE_DIR -PathType Container)) {
        Write-Log "ERROR: Prescription storage directory is missing at the configured path: $PRESCRIPTION_STORAGE_DIR"
        $PRESCRIPTION_BACKUP_FAILED = $true
    } else {
        try {
            $prescriptionFiles = @(Get-ChildItem -LiteralPath $PRESCRIPTION_STORAGE_DIR -File -Recurse -Force -ErrorAction Stop)
            if ($prescriptionFiles.Count -eq 0) {
                Write-Log "Prescription backup skipped: storage directory contains no files."
            } else {
                $PRESCRIPTION_ARCHIVE_FILE = "prescriptions_backup_$TIMESTAMP.zip"
                $PRESCRIPTION_ARCHIVE_PATH = Join-Path $BACKUP_DIR $PRESCRIPTION_ARCHIVE_FILE
                Compress-Archive `
                    -Path (Join-Path $PRESCRIPTION_STORAGE_DIR '*') `
                    -DestinationPath $PRESCRIPTION_ARCHIVE_PATH `
                    -CompressionLevel Optimal `
                    -Force `
                    -ErrorAction Stop
                Write-Log "Prescription archive created: $PRESCRIPTION_ARCHIVE_FILE"
            }
        } catch {
            Write-Log "ERROR: Could not create prescription archive: $_"
            $PRESCRIPTION_BACKUP_FAILED = $true
            $PRESCRIPTION_ARCHIVE_PATH = $null
        }
    }
}

# Check if rclone is installed
$rclonePath = (Get-Command rclone -ErrorAction SilentlyContinue).Path
if (-not $rclonePath) {
    Write-Log "WARNING: rclone is not installed. Skipping Google Drive upload."
    Write-Log "Download rclone from: https://rclone.org/downloads/"
    Write-Log "Backup saved locally at: $COMPRESSED_PATH"
    if ($PRESCRIPTION_ARCHIVE_PATH -or $PRESCRIPTION_BACKUP_FAILED) {
        Write-Log "ERROR: Prescription archive could not be uploaded because rclone is unavailable."
        $env:PGPASSWORD = ""
        exit 1
    }
    exit 0
}

# Check if rclone remote is configured
$remotes = & rclone listremotes 2>&1
if ($remotes -notmatch "^${GDRIVE_REMOTE}:") {
    Write-Log "WARNING: rclone remote '$GDRIVE_REMOTE' is not configured."
    Write-Log "Run 'rclone config' to set up Google Drive."
    Write-Log "Backup saved locally at: $COMPRESSED_PATH"
    if ($PRESCRIPTION_ARCHIVE_PATH -or $PRESCRIPTION_BACKUP_FAILED) {
        Write-Log "ERROR: Prescription archive could not be uploaded because the Google Drive remote is unavailable."
        $env:PGPASSWORD = ""
        exit 1
    }
    exit 0
}

# Upload to Google Drive
Write-Log "Uploading to Google Drive..."
$uploadResult = & rclone copy $COMPRESSED_PATH "${GDRIVE_REMOTE}:${GDRIVE_FOLDER}/" --progress 2>&1

if ($LASTEXITCODE -eq 0) {
    Write-Log "Successfully uploaded to Google Drive: ${GDRIVE_FOLDER}/${COMPRESSED_FILE}"
} else {
    Write-Log "WARNING: Google Drive upload failed. Backup saved locally."
    Write-Log "Error: $uploadResult"
}

if ($PRESCRIPTION_ARCHIVE_PATH) {
    $PRESCRIPTION_GDRIVE_PATH = "${GDRIVE_REMOTE}:${GDRIVE_FOLDER}/${PRESCRIPTION_GDRIVE_SUBFOLDER}/"
    Write-Log "Uploading prescription archive to Google Drive..."
    $prescriptionUploadResult = & rclone copy $PRESCRIPTION_ARCHIVE_PATH $PRESCRIPTION_GDRIVE_PATH --progress 2>&1
    if ($LASTEXITCODE -eq 0) {
        Write-Log "Prescription archive uploaded to Google Drive: ${PRESCRIPTION_GDRIVE_FOLDER}/${PRESCRIPTION_ARCHIVE_FILE}"
    } else {
        Write-Log "ERROR: Prescription archive upload failed."
        Write-Log "Error: $prescriptionUploadResult"
        $PRESCRIPTION_BACKUP_FAILED = $true
    }
}

# Clean up old local backups (keep last N)
Write-Log "Cleaning up old local backups..."
$localBackups = Get-ChildItem -Path $BACKUP_DIR -Filter "pharmacy_backup_*.sql.gz" | Sort-Object LastWriteTime -Descending
if ($localBackups.Count -gt $KEEP_LOCAL_BACKUPS) {
    $localBackups | Select-Object -Skip $KEEP_LOCAL_BACKUPS | ForEach-Object {
        Remove-Item $_.FullName -Force
        Write-Log "Deleted old local backup: $($_.Name)"
    }
}

if ($PRESCRIPTION_ARCHIVE_PATH) {
    $localPrescriptionArchives = @(Get-ChildItem -Path $BACKUP_DIR -Filter "prescriptions_backup_*.zip" | Sort-Object LastWriteTime -Descending)
    if ($localPrescriptionArchives.Count -gt $KEEP_LOCAL_PRESCRIPTION_ARCHIVES) {
        $localPrescriptionArchives | Select-Object -Skip $KEEP_LOCAL_PRESCRIPTION_ARCHIVES | ForEach-Object {
            Remove-Item $_.FullName -Force
            Write-Log "Deleted old local prescription archive: $($_.Name)"
        }
    }

    if (-not $PRESCRIPTION_BACKUP_FAILED) {
        $PRESCRIPTION_GDRIVE_PATH = "${GDRIVE_REMOTE}:${GDRIVE_FOLDER}/${PRESCRIPTION_GDRIVE_SUBFOLDER}/"
        $gdrivePrescriptionArchives = @(& rclone lsf $PRESCRIPTION_GDRIVE_PATH --files-only 2>$null | Where-Object { $_ -match '^prescriptions_backup_\d{8}_\d{6}\.zip$' } | Sort-Object -Descending)
        $prescriptionListingExitCode = $LASTEXITCODE
        if ($prescriptionListingExitCode -eq 0 -and $gdrivePrescriptionArchives.Count -gt $KEEP_GDRIVE_PRESCRIPTION_ARCHIVES) {
            $gdrivePrescriptionArchives | Select-Object -Skip $KEEP_GDRIVE_PRESCRIPTION_ARCHIVES | ForEach-Object {
                & rclone deletefile "${PRESCRIPTION_GDRIVE_PATH}$_"
                Write-Log "Deleted old Google Drive prescription archive: $_"
            }
        }
    }
}

# Clean up old Google Drive backups (keep last N)
Write-Log "Cleaning up old Google Drive backups..."
$gdriveFiles = @(& rclone lsf "${GDRIVE_REMOTE}:${GDRIVE_FOLDER}/" --files-only 2>$null |
    Where-Object { $_ -match '^pharmacy_backup_\d{8}_\d{6}\.sql\.gz$' } |
    Sort-Object -Descending)
$gdriveListingExitCode = $LASTEXITCODE
if ($gdriveListingExitCode -eq 0 -and $gdriveFiles.Count -gt $KEEP_GDRIVE_BACKUPS) {
    $gdriveFiles | Select-Object -Skip $KEEP_GDRIVE_BACKUPS | ForEach-Object {
        & rclone deletefile "${GDRIVE_REMOTE}:${GDRIVE_FOLDER}/$_"
        Write-Log "Deleted old backup from Google Drive: $_"
    }
}

Write-Log "Backup completed successfully!"
Write-Log "=========================================="

# Clear password
$env:PGPASSWORD = ""

if ($PRESCRIPTION_BACKUP_FAILED) {
    Write-Log "Backup task finished with a prescription backup error."
    exit 1
}

exit 0
