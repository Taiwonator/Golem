import React from 'react'
import Section from '../../layouts/Section'
import Button from "src/components/primitives/Button"
import Stack from '../../layouts/Stack'
import Text from '../../primitives/Text'
import TextDecorator from '../../primitives/TextDecorator'
import styles from './ChristmasAtGolem.module.scss'
import SETTINGS from 'src/styles/settings';
import Link from 'src/components/primitives/Link'

const ChristmasAtGolem: React.FC = () => {
  return (
    <Section id='christmas-at-golem' otherClassNames={styles['christmas__section']}>
      <Stack gap="large">
        <Text tag="h2" size="header--large" className={styles['christmas__main-title']}>
          🌟 <TextDecorator>Christmas at GOLEM 2026</TextDecorator> 🎁
        </Text>

        <div className={styles['video__wrapper']}>
          <video
            src="https://golem-uploads-bucket.s3.eu-west-2.amazonaws.com/videos/IMG_9415+(1).mp4"
            aria-label="Christmas at GOLEM"
            controls
            playsInline
            preload="metadata"
          />
        </div>
        <Button color={SETTINGS.orange} border>
          <Link to="/mission">
            View more
          </Link>
        </Button>
      </Stack>
    </Section>
  )
}

export default ChristmasAtGolem
