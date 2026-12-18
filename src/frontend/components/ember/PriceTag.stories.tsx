import type { Meta, StoryObj } from '@storybook/react-vite'
import { PriceTag } from './index'
const price = { available: true, currency: 'USD', finalCents: 2999 }

const meta = {
  title: 'Components/PriceTag',
  component: PriceTag,
  tags: ['autodocs'],
  parameters: {
    layout: 'centered',
    docs: {
      description: {
        component:
          'The provider supplies the currency and integer cents. A zero price is free. A missing offer is unavailable.'
      }
    }
  },
  args: { price }
} satisfies Meta<typeof PriceTag>
export default meta
type Story = StoryObj<typeof meta>

export const Standard: Story = {}
export const Discount: Story = {
  args: {
    price: {
      ...price,
      finalCents: 1499,
      originalCents: 2999,
      discountPercent: 50
    }
  }
}
export const CrossedOutOriginal: Story = {
  args: { ...Discount.args, hideDiscount: true }
}
export const Free: Story = { args: { price: { ...price, finalCents: 0 } } }
export const Unavailable: Story = {
  args: { price: { ...price, available: false } }
}
export const Missing: Story = { args: { price: undefined } }
