### Fixed

- A Pokebots VPS server no longer fills its disk with old server images. Each new build that the host downloaded left the one before it on disk, about 2 GB each, and on 2026-11-30 eleven of them filled the Resorsi VPS in three days. The host now deletes those old images around each download, and downloads nothing when the disk has less than 6 GiB free, so the other services keep working.
