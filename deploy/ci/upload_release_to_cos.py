#!/usr/bin/env python3
"""Upload a release tarball to COS and print a short-lived HTTPS download URL."""

from __future__ import annotations

import os
import sys

from qcloud_cos import CosConfig, CosS3Client


def main() -> int:
    secret_id = os.environ["TENCENTCLOUD_SECRET_ID"]
    secret_key = os.environ["TENCENTCLOUD_SECRET_KEY"]
    bucket = os.environ["COS_BUCKET"]
    region = os.environ.get("TENCENT_REGION", "ap-singapore")
    key = os.environ["COS_KEY"]
    local_path = os.environ["LOCAL_PATH"]
    expire_seconds = int(os.environ.get("COS_URL_EXPIRE_SECONDS", "3600"))

    if not bucket:
        print("COS_BUCKET is empty; set repository variable TENCENT_COS_DEPLOY_BUCKET", file=sys.stderr)
        return 1

    config = CosConfig(Region=region, SecretId=secret_id, SecretKey=secret_key)
    client = CosS3Client(config)

    client.upload_file(
        Bucket=bucket,
        LocalFilePath=local_path,
        Key=key,
        EnableMD5=True,
    )

    url = client.get_presigned_url(
        Method="GET",
        Bucket=bucket,
        Key=key,
        Expired=expire_seconds,
    )
    sys.stdout.write(url)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())