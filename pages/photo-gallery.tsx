import type { NextPage } from 'next'
import BaseLayout from 'src/components/layouts/BaseLayout'
import Main from 'src/components/pages/PhotoGallery'
import { GalleryProps } from 'src/components/pages/PhotoGallery/Gallery'
import { S3Client, ListObjectsV2Command } from "@aws-sdk/client-s3";

const PhotoGallery: NextPage<GalleryProps> = (props) => {

  return (
    <BaseLayout
      pageTitle='Golem | Photo & Video Gallery'
      metaData={{
        description: 'A quick look at the change we are making.',
        keywords: 'Videos, Photos, Golem, Pictures, Gallery, Volunteers, Missionary, Ministry'
      }}
    >
      <Main {...props} />
    </BaseLayout>
  )
}

export async function getStaticProps() {
  const client = new S3Client({
    region: process.env.S3_REGION,
    credentials: {
      accessKeyId: process.env.S3_ACCESS_KEY,
      secretAccessKey: process.env.S3_SECRET_KEY,
    },
    forcePathStyle: true,
  });

  const files: { Key?: string; LastModified?: Date }[] = []
  let continuationToken: string | undefined
  do {
    const response = await client.send(new ListObjectsV2Command({
      Bucket: 'golem-uploads-bucket',
      ContinuationToken: continuationToken,
    }))
    files.push(...(response.Contents || []))
    continuationToken = response.IsTruncated ? response.NextContinuationToken : undefined
  } while (continuationToken)

  const bucketUrl = `https://golem-uploads-bucket.s3.${process.env.S3_REGION}.amazonaws.com`
  const imageUrls = files
    .filter(file => file.Key && /^(gallery|videos)\/.+\.(jpe?g|png|gif|webp|avif|mp4|webm|ogg|mov|m4v)$/i.test(file.Key))
    .sort((a, b) => (b.LastModified?.getTime() || 0) - (a.LastModified?.getTime() || 0))
    .map(file => `${bucketUrl}/${file.Key.split('/').map(encodeURIComponent).join('/')}`)

  return {
    props: {
      imageUrls
    },
  }
}

export default PhotoGallery