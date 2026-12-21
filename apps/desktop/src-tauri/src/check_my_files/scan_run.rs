use std::collections::HashMap;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{channel, sync_channel, Receiver, RecvTimeoutError, Sender, TryRecvError};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use super::capped_reading::{cap_of, read_capped, read_with, read_zip_entry, OpenZip};
use super::folder_walker::walk_plan;
use super::scan_plan::Plan;
use super::scan_rules::{Candidate, Counts, JPEG_HEAD};
use crate::store_file::baseline_key;

type ReadFile = dyn Fn(&Candidate, &mut Option<OpenZip>) -> std::io::Result<Vec<u8>> + Send + Sync;

struct ReadOutcome {
    bytes: std::io::Result<Vec<u8>>,
    elapsed: Duration,
    limit: Duration,
    stuck: bool,
}

struct ActiveRead {
    reader: usize,
    started: std::time::Instant,
}

struct ReadTask {
    index: usize,
    candidate: Candidate,
    open: Option<OpenZip>,
}

fn spawn_reader(
    read_file: Arc<ReadFile>,
    cancelled: Arc<AtomicBool>,
    done: Sender<(usize, std::io::Result<Vec<u8>>, Option<OpenZip>)>,
) -> Sender<ReadTask> {
    let (tx, rx) = channel::<ReadTask>();
    std::thread::spawn(move || {
        while let Ok(task) = rx.recv() {
            let mut open = task.open;
            let read = if cancelled.load(Ordering::SeqCst) {
                Err(std::io::Error::other("stopped"))
            } else {
                match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                    read_file(&task.candidate, &mut open)
                })) {
                    Ok(read) => read,
                    Err(_) => {
                        open = None;
                        Err(std::io::Error::other("reader panicked"))
                    }
                }
            };
            if done.send((task.index, read, open)).is_err() {
                break;
            }
        }
    });
    tx
}

// ---------- One scan, streamed ----------

static NEXT_SCAN_GENERATION: AtomicU64 = AtomicU64::new(1);

/// How many files one `batch` hands the page, and how many the walker may run ahead of it.
pub(crate) const BATCH: usize = 64;
const AHEAD: usize = 256;
/// The most one batch reads ahead and holds for the page, by the sizes the walker counted. A batch stops short
/// once its files add up to this, so a folder of big documents holds about this much in memory at most.
/// One file bigger than this goes in a batch of its own.
const BATCH_BYTES: u64 = 16 * 1024 * 1024;
/// How many of a batch's files are read at once. Opening a file Windows hasn't touched in a while is slow, with
/// the disk and an antivirus checking it on open. One at a time, a batch of 64 cold files kept the page's checks
/// waiting for over a second. Eight cuts that wait several times over and holds no more bytes.
pub(crate) const READERS: usize = 8;
const READ_LIMIT: Duration = Duration::from_secs(20);

fn millis_ceil(duration: Duration) -> u64 {
    duration
        .as_millis()
        .saturating_add(u128::from(duration.subsec_nanos() % 1_000_000 != 0))
        .min(u64::MAX as u128) as u64
}

/// The lock, taken even after a thread panicked while holding it.
pub(crate) fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// What both walks report while they run, shared with their threads.
#[derive(Default)]
struct Progress {
    cancel: Arc<AtomicBool>,
    failed: AtomicBool,
    walked: AtomicBool,
    complete: AtomicBool,
    counted_files: AtomicU64,
    counted_bytes: AtomicU64,
    counted: AtomicBool,
    counts: Mutex<Counts>,
    records: Mutex<Vec<(u64, u64)>>,
}

fn guard_walker<T>(progress: &Progress, walk: impl FnOnce() -> T) -> Option<T> {
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(walk)) {
        Ok(result) => Some(result),
        Err(_) => {
            eprintln!("[Clotr] a scan walker stopped after a panic");
            progress.failed.store(true, Ordering::SeqCst);
            progress.cancel.store(true, Ordering::SeqCst);
            None
        }
    }
}

/// The files handed to the page so far that are still held.
/// - `live` holds the ones it hasn't finished checking, until a batch call names them as settled and says which
///   had finds. The page checks several at once and asks for the next batch early, so `live` can span two batches.
/// - `kept` holds the ones with finds, for Results' actions by index.
/// - `held` is their bytes, read as each batch was handed over and kept only until the page takes each one.
/// - `first` maps a file's content, its size, extension and a hash of its bytes, to the index it was first handed
///   over under. It's a key, never the bytes or a path.
#[derive(Default)]
struct Listed {
    next: usize,
    live: HashMap<usize, Candidate>,
    kept: HashMap<usize, Candidate>,
    held: HashMap<usize, ReadOutcome>,
    first: HashMap<(u64, [u8; 16]), usize>,
}

impl Listed {
    /// A file just read, handed over under the next index. It stays live, with its bytes held, until the
    /// page settles it.
    fn hand_over(&mut self, candidate: Candidate, read: ReadOutcome) -> Shown {
        let index = self.next;
        self.next += 1;
        // Only a whole file has a content key: two photos can share their first quarter megabyte.
        let whole_file = read.bytes.as_ref().ok().filter(|_| !candidate.head_only());
        let key = whole_file.and_then(|whole_file| content_key(&candidate.ext, whole_file));
        let dup_of = key.and_then(|key| self.first_index_of(key, index));
        let shown = Shown {
            index,
            name: candidate.name.clone(),
            folder: candidate.folder.clone(),
            place: candidate.place.clone(),
            parent: candidate.parent.clone(),
            ext: candidate.ext.clone(),
            size: candidate.size,
            kind: candidate.kind,
            dup_of,
            project: candidate.project,
            secret: candidate.secret,
            app_signin: candidate.app_signin,
            earlier: candidate.earlier,
            reads: candidate.check_bytes(),
            read_elapsed_ms: millis_ceil(read.elapsed),
            read_limit_ms: millis_ceil(read.limit),
            stuck: read.stuck,
        };
        self.live.insert(index, candidate);
        self.held.insert(index, read);
        shown
    }

    /// The index the same content was first handed over under, or None the first time, when `index` is noted.
    fn first_index_of(&mut self, key: (u64, [u8; 16]), index: usize) -> Option<usize> {
        if let Some(&first) = self.first.get(&key) {
            return Some(first);
        }
        self.first.insert(key, index);
        None
    }
}

// ---------- What the page sees of a file ----------

/// A file as the page sees it: never its path.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Shown {
    pub index: usize,
    pub name: String,
    pub folder: String,
    /// The folders between `folder` and the file, by name only and shortened ("…" stands for the ones left out).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub place: Vec<String>,
    /// The folder it sits in, by name only.
    pub parent: String,
    pub ext: String,
    pub size: u64,
    pub kind: &'static str,
    /// The same bytes were already handed over under this index, as another copy of the same file. Results shows
    /// the two as one entry. Left out for a file seen for the first time.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dup_of: Option<usize>,
    /// It sits inside a code project.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub project: bool,
    /// It's a file made to hold a key or a password (read only with the developer switch on, or in a chosen folder).
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub secret: bool,
    /// It's an app's own sign-in, kept in the app's own folder.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub app_signin: bool,
    /// In a Full scan, unchanged since the last one but read again because its record said it had something
    /// worth a look. The page never counts it towards "files that changed".
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub earlier: bool,
    /// The bytes the check reads (the head of a JPEG, all of anything else), which the time left weighs.
    pub reads: u64,
    /// How much of the 20 second limit the disk read used before the page got the bytes.
    pub read_elapsed_ms: u64,
    /// The same limit the page uses for the worker that checks these bytes.
    pub read_limit_ms: u64,
    /// The disk read passed its limit, so the page counts it as not read without starting a worker.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub stuck: bool,
}

/// A file's content key for `dupOf`: its size, and SHA-256 over its extension and bytes, cut to 16 bytes. An empty
/// file has no key (every empty file would otherwise be "the same").
fn content_key(ext: &str, bytes: &[u8]) -> Option<(u64, [u8; 16])> {
    use sha2::{Digest, Sha256};
    if bytes.is_empty() {
        return None;
    }
    let mut hasher = Sha256::new();
    hasher.update(ext.as_bytes());
    hasher.update(b"\0");
    hasher.update(bytes);
    let mut key = [0u8; 16];
    key.copy_from_slice(&hasher.finalize()[..16]);
    Some((bytes.len() as u64, key))
}

/// A candidate's bytes, read fresh. A zip entry comes out of its zip, and a plain file is held to its format's cap.
fn read_candidate(candidate: &Candidate) -> std::io::Result<Vec<u8>> {
    let path = &candidate.path;
    match &candidate.zip_entry {
        Some(entry_name) => read_zip_entry(path, entry_name, candidate.size),
        None => fs::File::open(path).and_then(|file| read_capped(file, cap_of(candidate.kind))),
    }
}

/// What the check reads of a candidate, a JPEG's head and everything else in full. Save a copy reads it whole.
pub(crate) fn read_for_check(candidate: &Candidate) -> std::io::Result<Vec<u8>> {
    if !candidate.head_only() {
        return read_candidate(candidate);
    }
    let mut bytes = Vec::new();
    fs::File::open(&candidate.path)?.take(JPEG_HEAD).read_to_end(&mut bytes)?;
    Ok(bytes)
}

#[derive(serde::Serialize)]
pub struct Total {
    pub files: u64,
    pub bytes: u64,
    /// The counting walk has finished, so `files` and `bytes` are the whole run's and the bar can show a share.
    pub counted: bool,
}

#[derive(serde::Serialize)]
pub struct Batch {
    pub files: Vec<Shown>,
    /// The walk is over and every file it found has been handed over.
    pub done: bool,
    pub counts: Counts,
    pub total: Total,
}

// ---------- The run ----------

/// One scan's state, kept only in memory and dropped when the next scan starts or Clotr closes, so results don't
/// outlive the run. The walker runs on its own thread and hands files over a small channel, so however big the
/// drive, only one batch's paths and the files worth a look are held here. A second walk of the same plan
/// only counts files and bytes, for the progress bar and the time left.
pub struct ScanRun {
    generation: u64,
    progress: Arc<Progress>,
    readers: usize,
    read_limit: Duration,
    read_file: Arc<ReadFile>,
    keeps_record: bool,
    salt: String,
    rx: Mutex<Option<Receiver<Candidate>>>,
    listed: Mutex<Listed>,
    /// Each reader's open zip, kept between batches while the walk hands over more entries from it.
    zips: Mutex<Vec<Option<OpenZip>>>,
}

impl ScanRun {
    // ---------- Starting ----------

    pub fn start(plan: Plan) -> ScanRun {
        Self::start_with(plan, READERS)
    }

    pub(crate) fn start_with(plan: Plan, readers: usize) -> ScanRun {
        #[cfg(test)]
        {
            return Self::start_inner(plan, readers, false);
        }
        #[cfg(not(test))]
        {
            Self::start_inner(plan, readers)
        }
    }

    #[cfg(test)]
    pub(crate) fn start_panicking(plan: Plan) -> ScanRun {
        Self::start_inner(plan, READERS, true)
    }

    fn start_inner(plan: Plan, readers: usize, #[cfg(test)] panic_walkers: bool) -> ScanRun {
        Self::start_configured(plan, readers, READ_LIMIT, Arc::new(read_with), #[cfg(test)] panic_walkers)
    }

    #[cfg(test)]
    pub(crate) fn start_with_reader(
        plan: Plan,
        readers: usize,
        read_limit: Duration,
        read_file: impl Fn(&Candidate, &mut Option<OpenZip>) -> std::io::Result<Vec<u8>> + Send + Sync + 'static,
    ) -> ScanRun {
        Self::start_configured(plan, readers, read_limit, Arc::new(read_file), false)
    }

    fn start_configured(
        plan: Plan,
        readers: usize,
        read_limit: Duration,
        read_file: Arc<ReadFile>,
        #[cfg(test)] panic_walkers: bool,
    ) -> ScanRun {
        let generation = NEXT_SCAN_GENERATION.fetch_add(1, Ordering::Relaxed);
        let progress = Arc::new(Progress::default());
        let keeps_record = plan.record;
        let salt = plan.ctx.salt.clone();
        let (tx, rx) = sync_channel(AHEAD);
        let mut counting = plan.clone();
        counting.record = false;

        // The walk that hands each file it finds to the page.
        let shared = progress.clone();
        std::thread::spawn(move || {
            let walked = guard_walker(&shared, || {
                #[cfg(test)]
                if panic_walkers {
                    panic!("synthetic walker panic");
                }
                walk_plan(&plan, &shared.cancel, Some(&shared.counts), |candidate| tx.send(candidate).is_ok())
            });
            if let Some(walked) = walked {
                *lock(&shared.records) = walked.records;
                shared.complete.store(walked.complete, Ordering::SeqCst);
            }
            shared.walked.store(true, Ordering::SeqCst);
            drop(tx); // only now, so the page's next batch hears the walk is over with its counts in place
        });

        // The walk that only counts, for the progress bar and the time left.
        let shared = progress.clone();
        std::thread::spawn(move || {
            let walked = guard_walker(&shared, || {
                #[cfg(test)]
                if panic_walkers {
                    panic!("synthetic walker panic");
                }
                walk_plan(&counting, &shared.cancel, None, |candidate| {
                    shared.counted_files.fetch_add(1, Ordering::Relaxed);
                    shared.counted_bytes.fetch_add(candidate.check_bytes(), Ordering::Relaxed);
                    true
                })
            });
            let Some(walked) = walked else { return };
            if walked.complete || walked.counts.capped_files {
                shared.counted.store(true, Ordering::SeqCst);
            }
        });

        ScanRun {
            generation,
            progress,
            readers: readers.max(1),
            read_limit,
            read_file,
            keeps_record,
            salt,
            rx: Mutex::new(Some(rx)),
            listed: Mutex::default(),
            zips: Mutex::new((0..readers.max(1)).map(|_| None).collect()),
        }
    }

    /// The id attached to this run's result cards and every action on their indices.
    pub fn generation(&self) -> u64 {
        self.generation
    }

    /// A by-index action is valid only for the scan whose results supplied the index.
    pub fn accepts_generation(&self, generation: u64) -> bool {
        self.generation == generation
    }

    // ---------- Batches ----------

    /// The next files to read, up to BATCH, waiting at most `wait` for the first. Each gets the index the page reads
    /// it by. `settled` names the files the page has finished checking since its last call, and `keep` the ones
    /// among them it still needs, its finds and files it couldn't open. Those stay for Results, and every other
    /// settled file is let go, bytes and all. A file not yet settled stays as it is, so the page can check one batch
    /// while it asks for the next.
    pub fn batch(&self, settled: &[usize], keep: &[usize], wait: Duration) -> Result<Batch, &'static str> {
        if self.progress.failed.load(Ordering::SeqCst) {
            self.cancel();
            return Err("scan-failed");
        }
        self.settle(settled, keep);
        let (got, done) = self.receive(wait);
        if self.progress.failed.load(Ordering::SeqCst) {
            self.cancel();
            return Err("scan-failed");
        }
        // Each file is read here once, outside every lock so a Stop never waits on a read, and hashed on the way.
        // The page's own read then takes these same bytes, and a later copy of a file already handed over says so.
        let read = self.read_all(got);
        if done || read.is_empty() {
            self.let_go_of_zips(); // no more entries are on their way just now
        }
        let mut listed = lock(&self.listed);
        let files = read
            .into_iter()
            .map(|(candidate, read)| listed.hand_over(candidate, read))
            .collect();
        let progress = &self.progress;
        Ok(Batch {
            files,
            done,
            counts: *lock(&progress.counts),
            total: Total {
                files: progress.counted_files.load(Ordering::Relaxed),
                bytes: progress.counted_bytes.load(Ordering::Relaxed),
                counted: progress.counted.load(Ordering::SeqCst),
            },
        })
    }

    /// Lets go of the files the page has finished checking, bytes and all, but keeps the ones in `keep`
    /// for Results.
    fn settle(&self, settled: &[usize], keep: &[usize]) {
        let mut listed = lock(&self.listed);
        for index in settled {
            listed.held.remove(index);
            let Some(candidate) = listed.live.remove(index) else {
                continue;
            };
            if keep.contains(index) {
                listed.kept.insert(*index, candidate);
            }
        }
    }

    /// Up to BATCH files from the walk, waiting at most `wait` for the first and stopping short at
    /// BATCH_BYTES, and whether the walk is over.
    fn receive(&self, wait: Duration) -> (Vec<Candidate>, bool) {
        let channel = lock(&self.rx);
        let Some(rx) = channel.as_ref() else {
            return (Vec::new(), true);
        };
        let mut got = Vec::new();
        let first = match rx.recv_timeout(wait) {
            Ok(candidate) => candidate,
            Err(RecvTimeoutError::Timeout) => return (got, false),
            Err(RecvTimeoutError::Disconnected) => return (got, true),
        };
        let mut bytes = first.size;
        got.push(first);
        while got.len() < BATCH && bytes < BATCH_BYTES {
            match rx.try_recv() {
                Ok(candidate) => {
                    bytes += candidate.size;
                    got.push(candidate);
                }
                Err(TryRecvError::Empty) => break,
                Err(TryRecvError::Disconnected) => return (got, true),
            }
        }
        (got, false)
    }

    /// A batch's files read several at once, each still read whole by one thread, and handed back in the order the
    /// walk found them.
    /// Each reader keeps its own open zip from one batch to the next in its slot in `zips`, so a big zip's list is
    /// read about once per reader rather than once per entry.
    fn read_all(&self, got: Vec<Candidate>) -> Vec<(Candidate, ReadOutcome)> {
        let count = got.len();
        let readers = self.readers.min(count);
        let mut bytes: Vec<Option<ReadOutcome>> = (0..count).map(|_| None).collect();
        let mut active: HashMap<usize, ActiveRead> = HashMap::new();
        let mut free: Vec<usize> = (0..readers).rev().collect();
        let mut next = 0;
        let (tx, rx) = channel();
        let mut senders: Vec<Sender<ReadTask>> = (0..readers)
            .map(|_| spawn_reader(self.read_file.clone(), self.progress.cancel.clone(), tx.clone()))
            .collect();

        while next < count || !active.is_empty() {
            if self.is_cancelled() {
                for (index, task) in active.drain() {
                    bytes[index] = Some(ReadOutcome {
                        bytes: Err(std::io::Error::other("stopped")),
                        elapsed: task.started.elapsed(),
                        limit: self.read_limit,
                        stuck: false,
                    });
                    free.push(task.reader);
                }
                for slot in bytes.iter_mut().skip(next) {
                    if slot.is_none() {
                        *slot = Some(ReadOutcome {
                            bytes: Err(std::io::Error::other("stopped")),
                            elapsed: Duration::ZERO,
                            limit: self.read_limit,
                            stuck: false,
                        });
                    }
                }
                break;
            }

            let expired: Vec<usize> = active
                .iter()
                .filter_map(|(&index, task)| (task.started.elapsed() >= self.read_limit).then_some(index))
                .collect();
            for index in expired {
                if let Some(task) = active.remove(&index) {
                    bytes[index] = Some(ReadOutcome {
                        bytes: Err(std::io::Error::other("stuck")),
                        elapsed: self.read_limit,
                        limit: self.read_limit,
                        stuck: true,
                    });
                    // The old reader may still be in the OS call. Drop its sender and give this slot a fresh thread.
                    senders[task.reader] = spawn_reader(self.read_file.clone(), self.progress.cancel.clone(), tx.clone());
                    free.push(task.reader);
                }
            }

            while next < count && !free.is_empty() {
                let index = next;
                next += 1;
                let reader = free.pop().expect("a free reader was checked");
                let open = lock(&self.zips).get_mut(reader).and_then(Option::take);
                let started = std::time::Instant::now();
                active.insert(index, ActiveRead { reader, started });
                senders[reader]
                    .send(ReadTask { index, candidate: got[index].clone(), open })
                    .expect("a live reader accepts its next file");
            }

            if active.is_empty() {
                continue;
            }
            let until_deadline = active
                .values()
                .map(|task| self.read_limit.saturating_sub(task.started.elapsed()))
                .min()
                .unwrap_or_default();
            // Poll briefly so Stop does not wait for a reader's deadline to wake this batch.
            let wait = until_deadline.min(Duration::from_millis(10));
            match rx.recv_timeout(wait) {
                Ok((index, read, open)) => {
                    let Some(task) = active.remove(&index) else {
                        continue;
                    };
                    let elapsed = task.started.elapsed();
                    if elapsed >= self.read_limit {
                        bytes[index] = Some(ReadOutcome {
                            bytes: Err(std::io::Error::other("stuck")),
                            elapsed: self.read_limit,
                            limit: self.read_limit,
                            stuck: true,
                        });
                    } else {
                        if let Some(slot) = lock(&self.zips).get_mut(task.reader) {
                            *slot = open;
                        }
                        bytes[index] = Some(ReadOutcome { bytes: read, elapsed, limit: self.read_limit, stuck: false });
                    }
                    free.push(task.reader);
                }
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => {
                    for (index, task) in active.drain() {
                        bytes[index] = Some(ReadOutcome {
                            bytes: Err(std::io::Error::other("not read")),
                            elapsed: task.started.elapsed(),
                            limit: self.read_limit,
                            stuck: false,
                        });
                        free.push(task.reader);
                    }
                }
            }
        }
        drop(senders);
        drop(tx);

        got.into_iter()
            .zip(bytes)
            .map(|(candidate, read)| {
                let read = read.unwrap_or_else(|| ReadOutcome {
                    bytes: Err(std::io::Error::other("not read")),
                    elapsed: Duration::ZERO,
                    limit: self.read_limit,
                    stuck: false,
                });
                (candidate, read)
            })
            .collect()
    }

    // ---------- A file by its index ----------

    fn with<T>(&self, index: usize, action: impl FnOnce(&Candidate) -> T) -> Option<T> {
        let listed = lock(&self.listed);
        listed.live.get(&index).or_else(|| listed.kept.get(&index)).map(action)
    }

    /// A handed-over file's bytes by its index. The first time, it takes the bytes its batch already read, so
    /// they're held no longer. After that it reads fresh each time, without caching.
    /// It's `None` for an index this run doesn't hold or once cancelled, and `Some(Err(_))` for a file that can't
    /// be read, which shows as "not read" rather than "clean".
    /// A zip entry is read out of its own zip, and an encrypted one fails here, the same "not read" path a locked
    /// file takes. A plain file that grew past its format's cap since it was found is "not read" too.
    pub fn read(&self, index: usize) -> Option<std::io::Result<Vec<u8>>> {
        if self.is_cancelled() {
            return None;
        }
        if let Some(bytes) = lock(&self.listed).held.remove(&index) {
            return Some(bytes.bytes);
        }
        let candidate = self.with(index, |file| Candidate {
            path: file.path.clone(),
            name: String::new(),
            folder: String::new(),
            place: Vec::new(),
            parent: String::new(),
            ext: String::new(),
            size: file.size,
            kind: file.kind,
            zip_entry: file.zip_entry.clone(),
            project: file.project,
            secret: file.secret,
            app_signin: false,
            on_disk_size: 0,
            modified: 0,
            earlier: file.earlier,
        })?;
        Some(read_candidate(&candidate))
    }

    /// The real file's size and modified time as the scan saw them, the zip's for an entry inside one.
    /// *Move it somewhere private* and *Move to the Recycle Bin* compare against these before they touch anything,
    /// so a file that changed since the scan looked at it is refused rather than acted on blind.
    pub fn stamp_of(&self, index: usize) -> Option<(u64, u64)> {
        self.with(index, |file| (file.on_disk_size, file.modified))
    }

    /// What *Leave this folder out* and *Leave files like this out* would leave out for a handed-over file. That's
    /// its folder's path, the one holding the zip for an entry inside one, or its type, never anything the page sent.
    pub fn exclusion_for(&self, index: usize, what: &str) -> Option<(&'static str, String)> {
        self.with(index, |file| match what {
            "folder" => file.path.parent().map(|folder| ("folder", folder.to_string_lossy().into_owned())),
            "type" if !file.ext.is_empty() => Some(("type", file.ext.clone())),
            _ => None,
        })
        .flatten()
    }

    /// A handed-over file's own path, by its index. *Open the folder*, *Ignore* and *Save a copy...* all act by
    /// index, never by a path the page handed back.
    pub fn path_of(&self, index: usize) -> Option<PathBuf> {
        self.with(index, |file| file.path.clone())
    }

    // ---------- Stop, and the Full scan record ----------

    /// Stops the run. Both walks halt at their next file, and no further file is read.
    pub fn cancel(&self) {
        self.progress.cancel.store(true, Ordering::SeqCst);
        lock(&self.rx).take(); // a walker waiting on a full channel hears it close and stops there
        lock(&self.listed).held.clear(); // bytes the page will never take now
        self.let_go_of_zips();
    }

    fn let_go_of_zips(&self) {
        lock(&self.zips).iter_mut().for_each(|slot| *slot = None);
    }

    pub fn is_cancelled(&self) -> bool {
        self.progress.cancel.load(Ordering::SeqCst)
    }

    /// The Full scan record, once, and only for a Full scan whose walk got through every drive and wasn't cancelled.
    /// The page asks for it in `scan_end`, after reading every file the walk handed over.
    /// It names the files it couldn't read, kept back from each batch for this. They come out of the record, so the
    /// next Quick scan reads them again rather than trusting a file nobody looked inside.
    /// It also names the ones that had something worth a look this time. Every other entry's bit is unset, whatever
    /// it carried before, since only a file actually read this run can earn it back.
    pub fn full_record(&self, unread: &[usize], flagged: &[usize]) -> Option<Vec<(u64, u64, bool)>> {
        let progress = &self.progress;
        let whole = self.keeps_record
            && !self.is_cancelled()
            && !progress.failed.load(Ordering::SeqCst)
            && progress.walked.load(Ordering::SeqCst)
            && progress.complete.load(Ordering::SeqCst);
        if !whole {
            return None;
        }
        let unread_keys = self.record_keys(unread);
        let flagged_keys = self.record_keys(flagged);
        let records = std::mem::take(&mut *lock(&progress.records));
        Some(
            records
                .into_iter()
                .filter(|(key, _)| !unread_keys.contains(key))
                .map(|(key, stamp)| (key, stamp, flagged_keys.contains(&key)))
                .collect(),
        )
    }

    /// The record keys of the handed-over files at `indexes`.
    fn record_keys(&self, indexes: &[usize]) -> std::collections::HashSet<u64> {
        indexes
            .iter()
            .filter_map(|&index| self.path_of(index))
            .map(|path| baseline_key(&self.salt, &path))
            .collect()
    }

    /// The tests' own run: `files` already listed, at indexes 0, 1, 2...
    #[cfg(test)]
    pub fn listed(files: Vec<Candidate>) -> ScanRun {
        let mut listed = Listed::default();
        for candidate in files {
            listed.live.insert(listed.next, candidate);
            listed.next += 1;
        }
        ScanRun {
            generation: NEXT_SCAN_GENERATION.fetch_add(1, Ordering::Relaxed),
            progress: Arc::default(),
            readers: READERS,
            read_limit: READ_LIMIT,
            read_file: Arc::new(read_with),
            keeps_record: false,
            salt: String::new(),
            rx: Mutex::new(None),
            listed: Mutex::new(listed),
            zips: Mutex::new((0..READERS).map(|_| None).collect()),
        }
    }
}

impl Drop for ScanRun {
    /// A run that's replaced or closed stops both its walks, the counting one included.
    fn drop(&mut self) {
        self.progress.cancel.store(true, Ordering::SeqCst);
    }
}

// ---------- Results' actions: a fix writes a new file, never the one that was read ----------

/// Whether `a` and `b` are the same file on disk, as far as a plain path compare can tell. Windows paths ignore
/// case. This doesn't touch the disk, so it catches the match before anything is written.
/// In `write_copy` it guards the original. Windows' own Save dialog won't usually offer the original's name back,
/// but a person can still type it in by hand, so the refusal is checked here.
pub fn same_path(a: &Path, b: &Path) -> bool {
    a.to_string_lossy().to_ascii_lowercase() == b.to_string_lossy().to_ascii_lowercase()
}

/// *Save a copy with them hidden* and *Save a copy without the place*. The engine in the scan worker already
/// redacted or redrawn `bytes`, and they go to `dest`, never to `original`. Even an attempt to overwrite the file
/// the scan read is refused, so a fix can't touch the source it came from.
pub fn write_copy(dest: &Path, original: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if same_path(dest, original) {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "a copy refuses the original's own path",
        ));
    }
    fs::write(dest, bytes)
}
